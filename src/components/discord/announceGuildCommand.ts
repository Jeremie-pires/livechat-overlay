import { ChatInputCommandInteraction, EmbedBuilder, SlashCommandBuilder, TextChannel } from 'discord.js';
import { classifyDiscordError, mintRunId, persistBroadcastRun } from '../../services/broadcastClassifier';
import { announceMessageOption, beginOwnerAnnounce } from './ownerCommands';

export const announceGuildCommand = () => ({
  data: new SlashCommandBuilder()
    .setName('announce-guild')
    .setDescription(rosetty.t('announceGuildCommandDescription')!)
    .addStringOption((option) =>
      option.setName('guild_id').setDescription(rosetty.t('announceGuildCommandOptionGuildId')!).setRequired(true),
    )
    .addStringOption(announceMessageOption),
  bypassChannelCheck: true,
  handler: async (interaction: ChatInputCommandInteraction) => {
    const message = await beginOwnerAnnounce(interaction);
    if (message === null) return;

    const guildId = interaction.options.getString('guild_id', true);

    const guild = await prisma.guild.findFirst({
      where: { id: guildId },
      select: { channelId: true },
    });

    if (!guild?.channelId) {
      await interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setTitle(rosetty.t('error')!)
            .setDescription(rosetty.t('noChannelConfigured')!)
            .setColor(0xe74c3c),
        ],
      });
      return;
    }

    const runId = mintRunId();
    let delivered = false;

    try {
      const channel = await discordClient.channels.fetch(guild.channelId);
      if (!channel || !channel.isTextBased()) throw new Error('Channel not found or not text-based');

      await (channel as TextChannel).send({
        embeds: [
          new EmbedBuilder().setTitle(rosetty.t('announceCommandTitle')!).setDescription(message).setColor(0x3498db),
        ],
      });
      delivered = true;

      await interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setTitle(rosetty.t('success')!)
            .setDescription(rosetty.t('announceCommandAnswer', { count: '1' })!)
            .setColor(0x2ecc71),
        ],
      });
    } catch (err) {
      if (!delivered) {
        const { errorCode, errorReason } = classifyDiscordError(err);
        await persistBroadcastRun(runId, [
          { guildId, channelId: guild.channelId, status: 'FAILED', errorCode, errorReason },
        ]);
        await interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setTitle(rosetty.t('error')!)
              .setDescription(rosetty.t('commandError')!)
              .setColor(0xe74c3c),
          ],
        });
      }
    }

    if (delivered) {
      await persistBroadcastRun(runId, [{ guildId, channelId: guild.channelId, status: 'SUCCESS' }]);
    }
  },
});
