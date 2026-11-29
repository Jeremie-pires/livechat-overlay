import { ChatInputCommandInteraction, EmbedBuilder, MessageFlags, SlashCommandStringOption } from 'discord.js';

// Owner-only commands: replies "not allowed" and returns true when the caller is not the bot owner.
export async function rejectNonOwner(interaction: ChatInputCommandInteraction): Promise<boolean> {
  if (env.DISCORD_OWNER_ID && interaction.user.id === env.DISCORD_OWNER_ID) return false;
  await interaction.reply({
    embeds: [new EmbedBuilder().setTitle(rosetty.t('notAllowed')!).setColor(0xe74c3c)],
    flags: MessageFlags.Ephemeral,
  });
  return true;
}

// The announcement text option shared by /announce and /announce-guild.
export const announceMessageOption = (option: SlashCommandStringOption) =>
  option.setName('message').setDescription(rosetty.t('announceCommandOptionDescription')!).setRequired(true);

// Common start of the announce handlers: owner check, deferred ephemeral reply, then the announcement text.
// Returns null when the caller was refused.
export async function beginOwnerAnnounce(interaction: ChatInputCommandInteraction): Promise<string | null> {
  if (await rejectNonOwner(interaction)) return null;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  return interaction.options.getString('message', true);
}
