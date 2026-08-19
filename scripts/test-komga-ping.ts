#!/usr/bin/env tsx
/**
 * One-off manual test: fetch the first issue of a named Komga series and post
 * it to #comics as a real Discord embed with the cover attached. NOT part of
 * the Phase 3 comics job (still a stub) — just verifies the Komga -> Discord
 * path end to end with real data.
 *
 * Run with: npx tsx scripts/test-komga-ping.ts ["series name"]
 */
import { AttachmentBuilder } from 'discord.js';
import { loadConfig } from '../src/config.js';
import { createRootLogger } from '../src/logger.js';
import { DiscordBot, EmbedBuilder } from '../src/clients/discord.js';
import { KomgaClient } from '../src/clients/komga.js';

async function main(): Promise<void> {
  const seriesName = process.argv[2] ?? 'Silver Surfer: Black';
  const config = loadConfig();
  const logger = createRootLogger(config.LOG_LEVEL);

  const komga = new KomgaClient({
    internalUrl: config.KOMGA_INTERNAL_URL,
    publicUrl: config.KOMGA_PUBLIC_URL,
    ...(config.KOMGA_API_KEY ? { apiKey: config.KOMGA_API_KEY } : {}),
    ...(config.KOMGA_USER ? { user: config.KOMGA_USER } : {}),
    ...(config.KOMGA_PASSWORD ? { password: config.KOMGA_PASSWORD } : {}),
    logger,
  });

  const seriesPage = await komga.listSeries({ search: seriesName, size: 1 });
  const series = seriesPage.content[0];
  if (!series) throw new Error(`no Komga series found matching "${seriesName}"`);

  const booksPage = await komga.listBooksInSeries(series.id, { size: 1 });
  const firstIssue = booksPage.content[0];
  if (!firstIssue) throw new Error(`series "${series.name}" has no books`);

  const coverBytes = await komga.getBookThumbnail(firstIssue.id);
  const attachment = new AttachmentBuilder(coverBytes, { name: 'cover.jpg' });

  const embed = new EmbedBuilder()
    .setTitle(firstIssue.metadata.title || firstIssue.name)
    .setURL(komga.publicBookDeepLink(firstIssue.id))
    .setDescription((firstIssue.metadata.summary || 'No summary available.').slice(0, 300))
    .setThumbnail('attachment://cover.jpg')
    .setFooter({ text: `${series.name} — issue ${firstIssue.metadata.number}` })
    .setColor(0x5865f2);

  const bot = new DiscordBot({ token: config.DISCORD_TOKEN, logger });
  await bot.ready();
  const channel = await bot.client.channels.fetch(config.CHANNEL_COMICS);
  if (!channel?.isTextBased() || !('send' in channel)) throw new Error('comics channel not sendable');
  await channel.send({ embeds: [embed], files: [attachment] });

  logger.info('test comic ping sent', { series: series.name, book: firstIssue.name });
  bot.client.destroy();
}

void main();
