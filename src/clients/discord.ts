import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  ComponentType,
  EmbedBuilder,
  GatewayIntentBits,
  StringSelectMenuBuilder,
  type ButtonComponent,
  type ButtonInteraction,
  type Interaction,
  type Message,
  type MessageActionRowComponentBuilder,
  type StringSelectMenuInteraction,
} from 'discord.js';
import type { Logger } from '../logger.js';

export interface DiscordClientOptions {
  token: string;
  logger: Logger;
}

export interface ButtonSpec {
  customId: string;
  label: string;
  style: ButtonStyle;
  disabled?: boolean;
}

export interface SelectOptionSpec {
  label: string;
  value: string;
  description?: string;
}

/**
 * Gateway-only wrapper (no HTTP interactions endpoint, no privileged intents).
 * Owns login, posting, editing, and component construction; interaction routing
 * lives in src/interactions/router.ts.
 */
export class DiscordBot {
  readonly client: Client;
  #logger: Logger;

  constructor(opts: DiscordClientOptions) {
    this.#logger = opts.logger;
    this.client = new Client({ intents: [GatewayIntentBits.Guilds] });
    this.client.login(opts.token).catch((err) => {
      this.#logger.error('discord login failed', { err });
      throw err;
    });
  }

  async ready(): Promise<void> {
    if (this.client.isReady()) return;
    await new Promise<void>((resolve) => this.client.once('clientReady', () => resolve()));
  }

  onInteraction(handler: (interaction: Interaction) => Promise<void>): void {
    this.client.on('interactionCreate', (interaction) => {
      void handler(interaction).catch((err: unknown) => this.#logger.error('interaction handler threw', { err }));
    });
  }

  async sendEmbed(
    channelId: string,
    embed: EmbedBuilder,
    components: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [],
    files: AttachmentBuilder[] = [],
  ): Promise<Message> {
    const channel = await this.client.channels.fetch(channelId);
    if (!channel?.isTextBased() || !('send' in channel)) {
      throw new Error(`channel ${channelId} is not a sendable text channel`);
    }
    return channel.send({ embeds: [embed], components, files });
  }

  async sendPlain(channelId: string, content: string): Promise<Message> {
    const channel = await this.client.channels.fetch(channelId);
    if (!channel?.isTextBased() || !('send' in channel)) {
      throw new Error(`channel ${channelId} is not a sendable text channel`);
    }
    return channel.send({ content });
  }

  async editMessage(
    channelId: string,
    messageId: string,
    update: { embeds?: EmbedBuilder[]; components?: ActionRowBuilder<MessageActionRowComponentBuilder>[] },
  ): Promise<Message> {
    const channel = await this.client.channels.fetch(channelId);
    if (!channel?.isTextBased() || !('messages' in channel)) {
      throw new Error(`channel ${channelId} cannot fetch messages`);
    }
    const message = await channel.messages.fetch(messageId);
    return message.edit(update);
  }
}

export function buildButtonRow(buttons: ButtonSpec[]): ActionRowBuilder<MessageActionRowComponentBuilder> {
  const row = new ActionRowBuilder<MessageActionRowComponentBuilder>();
  for (const spec of buttons) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(spec.customId)
        .setLabel(spec.label)
        .setStyle(spec.style)
        .setDisabled(spec.disabled ?? false),
    );
  }
  return row;
}

/** Rebuilds a message's existing button row with every button disabled — for after an action is taken. */
export function disabledButtonRow(interaction: ButtonInteraction): ActionRowBuilder<MessageActionRowComponentBuilder> {
  const buttons = interaction.message.components
    .filter((row): row is Extract<typeof row, { type: ComponentType.ActionRow }> => row.type === ComponentType.ActionRow)
    .flatMap((row) => row.components)
    .filter((c): c is ButtonComponent => c.type === ComponentType.Button);

  return buildButtonRow(buttons.map((b) => ({ customId: b.customId ?? '', label: b.label ?? '', style: b.style, disabled: true })));
}

export function buildStringSelect(
  customId: string,
  placeholder: string,
  options: SelectOptionSpec[],
): ActionRowBuilder<MessageActionRowComponentBuilder> {
  if (options.length > 25) {
    throw new Error(`buildStringSelect: ${options.length} options exceeds Discord's 25-option cap`);
  }
  const select = new StringSelectMenuBuilder()
    .setCustomId(customId)
    .setPlaceholder(placeholder)
    .setMinValues(1)
    .setMaxValues(options.length)
    .addOptions(
      options.map((o) => (o.description ? { label: o.label, value: o.value, description: o.description } : { label: o.label, value: o.value })),
    );
  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(select);
}

export function isButtonInteraction(interaction: Interaction): interaction is ButtonInteraction {
  return interaction.isButton();
}

export function isSelectInteraction(interaction: Interaction): interaction is StringSelectMenuInteraction {
  return interaction.isStringSelectMenu();
}

export { AttachmentBuilder, ButtonStyle, EmbedBuilder };
