import { randomUUID } from 'crypto';
import { CommandInteraction, EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { hashToken } from '../../services/session';

export const clientCommand = () => ({
  data: new SlashCommandBuilder()
    .setName(rosetty.t('clientCommand')!)
    .setDescription(rosetty.t('clientCommandDescription')!),
  bypassChannelCheck: true,
  handler: async (interaction: CommandInteraction) => {
    const parsed = new URL(env.API_URL);
    parsed.port = '';
    const baseUrl = parsed.toString().replace(/\/$/, '');
    // A session without a guild can never join a room: refuse instead of handing out a dead token.
    const { guildId } = interaction;
    if (!guildId) {
      await interaction.reply({ content: rosetty.t('clientCommandGuildOnly')!, flags: MessageFlags.Ephemeral });
      return;
    }
    const discordUserId = interaction.user.id;
    const displayName = interaction.user.displayName || interaction.user.username;

    const token = randomUUID();
    const tokenHash = hashToken(token);

    await prisma.$transaction([
      prisma.clientSession.deleteMany({ where: { discordUserId } }),
      prisma.clientSession.create({ data: { tokenHash, discordUserId, displayName, guildId } }),
    ]);

    await interaction.reply({
      embeds: [
        new EmbedBuilder().setDescription(rosetty.t('clientCommandsAnswer')!).addFields(
          { name: rosetty.t('clientCommandsUrlLabel')!, value: `\`${baseUrl}\``, inline: false },
          { name: rosetty.t('clientCommandsGuildIdLabel')!, value: `\`${guildId}\``, inline: false },
          {
            name: rosetty.t('clientCommandsTokenLabel')!,
            value: `\`${token}\`\n${rosetty.t('clientCommandsTokenHelp')!}`,
            inline: false,
          },
        ),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
});
