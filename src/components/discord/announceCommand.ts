import { ChatInputCommandInteraction, EmbedBuilder, SlashCommandBuilder } from 'discord.js';
import { broadcastToAllGuilds } from '../../services/broadcast';
import { announceMessageOption, beginOwnerAnnounce } from './ownerCommands';

export const announceCommand = () => ({
  data: new SlashCommandBuilder()
    .setName('announce')
    .setDescription(rosetty.t('announceCommandDescription')!)
    .addStringOption(announceMessageOption),
  bypassChannelCheck: true,
  handler: async (interaction: ChatInputCommandInteraction) => {
    const message = await beginOwnerAnnounce(interaction);
    if (message === null) return;

    const results = await broadcastToAllGuilds(rosetty.t('announceCommandTitle')!, message, 0x3498db);

    const sent = results.filter((r) => r.status === 'SUCCESS').length;
    const failed = results.filter((r) => r.status === 'FAILED').length;

    const summary =
      rosetty.t('announceCommandAnswer', { count: String(sent) })! +
      (failed > 0 ? '\n' + rosetty.t('announceCommandFailures', { count: String(failed) })! : '');

    await interaction.editReply({
      embeds: [
        new EmbedBuilder()
          .setTitle(rosetty.t('success')!)
          .setDescription(summary)
          .setColor(failed > 0 ? 0xf59e0b : 0x2ecc71),
      ],
    });
  },
});
