
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { getGuild, save } from './store.js';

const ADMIN = PermissionFlagsBits.ManageGuild;
let canReadMessages = true;

export function setCanReadMessages(value) {
  canReadMessages = value;
}

const NO_CONTENT_NOTE =
  'El bot no tiene activado el permiso Message Content.';

export const commands = [
  new SlashCommandBuilder()
    .setName('ticket-setup')
    .setDescription('Configurar el sistema de soporte')
    .setDefaultMemberPermissions(ADMIN)
    .addChannelOption(o => o.setName('category')
      .setDescription('Categoría donde se crearán los tickets')
      .addChannelTypes(ChannelType.GuildCategory)
      .setRequired(true))
    .addRoleOption(o => o.setName('role')
      .setDescription('Rol del equipo de soporte')
      .setRequired(true))
    .addChannelOption(o => o.setName('log')
      .setDescription('Canal para guardar registros')
      .addChannelTypes(ChannelType.GuildText))
    .addStringOption(o => o.setName('message')
      .setDescription('Mensaje inicial de los tickets')
      .setMaxLength(1000)),

  new SlashCommandBuilder()
    .setName('ticket-panel')
    .setDescription('Publicar el panel de soporte')
    .setDefaultMemberPermissions(ADMIN),

  new SlashCommandBuilder()
    .setName('ticket-add')
    .setDescription('Agregar una persona a un ticket')
    .addUserOption(o => o.setName('user')
      .setDescription('Persona que deseas agregar')
      .setRequired(true)),

  new SlashCommandBuilder()
    .setName('ticket-close')
    .setDescription('Cerrar el ticket actual'),
].map(c => c.toJSON());

const TICKET_NAME = /^ticket-/;

export async function handleCommand(interaction) {
  const settings = await getGuild(interaction.guildId);

  if (interaction.commandName === 'ticket-setup') {
    settings.categoryId = interaction.options.getChannel('category').id;
    settings.supportRoleId = interaction.options.getRole('role').id;

    const log = interaction.options.getChannel('log');
    if (log) settings.logChannelId = log.id;

    const message = interaction.options.getString('message');
    if (message) settings.welcome = message;

    await save();

    await interaction.reply({
      content: '¡Configuración guardada correctamente!',
      ephemeral: true,
    });
    return;
  }

  if (interaction.commandName === 'ticket-panel') {
    if (!settings.categoryId || !settings.supportRoleId) {
      await interaction.reply({
        content: 'Primero ejecutá /ticket-setup para configurar el soporte.',
        ephemeral: true,
      });
      return;
    }

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('open_denuncia')
        .setLabel('🚨 Denuncias')
        .setStyle(ButtonStyle.Danger),

      new ButtonBuilder()
        .setCustomId('open_consulta')
        .setLabel('❓ Dudas y consultas')
        .setStyle(ButtonStyle.Primary),
    );

    const embed = new EmbedBuilder()
      .setTitle('🎫 CENTRO DE SOPORTE')
      .setDescription(
        '¡Bienvenido al centro de atención!\n\n' +
        'Seleccioná una de las siguientes opciones para recibir ayuda.\n\n' +
        '🚨 **Denuncias**\n' +
        'Informá sobre una situación o un miembro del servidor.\n\n' +
        '❓ **Dudas y consultas**\n' +
        'Realizá preguntas o solicitá asistencia al equipo.'
      )
      .setColor(0x5865f2)
      .setFooter({ text: 'Sistema de soporte' });

    await interaction.channel.send({
      embeds: [embed],
      components: [row],
    });

    await interaction.reply({
      content: '¡Panel de soporte publicado!',
      ephemeral: true,
    });
    return;
  }

  if (interaction.commandName === 'ticket-add') {
    if (!TICKET_NAME.test(interaction.channel?.name ?? '')) {
      await interaction.reply({
        content: 'Este comando solamente se puede usar dentro de un ticket.',
        ephemeral: true,
      });
      return;
    }

    const user = interaction.options.getUser('user');

    await interaction.channel.permissionOverwrites.edit(user.id, {
      ViewChannel: true,
      SendMessages: true,
      ReadMessageHistory: true,
    });

    await interaction.reply({
      content: `Se agregó a <@${user.id}> al ticket.`,
    });
    return;
  }

  if (interaction.commandName === 'ticket-close') {
    if (!TICKET_NAME.test(interaction.channel?.name ?? '')) {
      await interaction.reply({
        content: 'Este comando solamente se puede usar dentro de un ticket.',
        ephemeral: true,
      });
      return;
    }

    await interaction.reply({ content: 'Cerrando el ticket...' });
    await closeTicket(interaction.channel, interaction.user, settings);
  }
}

export async function handleButton(interaction) {
  const settings = await getGuild(interaction.guildId);

  if (
    interaction.customId === 'open_denuncia' ||
    interaction.customId === 'open_consulta'
  ) {
    if (!settings.categoryId || !settings.supportRoleId) {
      await interaction.reply({
        content: 'El sistema todavía no está configurado.',
        ephemeral: true,
      });
      return;
    }

    const existing = settings.open[interaction.user.id];

    if (existing && interaction.guild.channels.cache.has(existing)) {
      await interaction.reply({
        content: `Ya tenés un ticket abierto: <#${existing}>`,
        ephemeral: true,
      });
      return;
    }

    const isDenuncia = interaction.customId === 'open_denuncia';
    const tipo = isDenuncia ? 'denuncia' : 'consulta';

    settings.counter += 1;

    const channel = await interaction.guild.channels.create({
      name: `ticket-${tipo}-${String(settings.counter).padStart(4, '0')}`,
      type: ChannelType.GuildText,
      parent: settings.categoryId,
      topic: `${tipo} de ${interaction.user.tag}`,
      permissionOverwrites: [
        {
          id: interaction.guild.roles.everyone.id,
          deny: [PermissionFlagsBits.ViewChannel],
        },
        {
          id: interaction.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.AttachFiles,
          ],
        },
        {
          id: settings.supportRoleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.AttachFiles,
          ],
        },
        {
          id: interaction.client.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.ManageChannels,
          ],
        },
      ],
    });

    settings.open[interaction.user.id] = channel.id;
    await save();

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('close_ticket')
        .setLabel('🔒 Cerrar ticket')
        .setStyle(ButtonStyle.Danger),
    );

    const embed = new EmbedBuilder()
      .setTitle(isDenuncia ? '🚨 Nueva denuncia' : '❓ Nueva consulta')
      .setDescription(
        settings.welcome ||
        '¡Gracias por abrir un ticket! Explicá tu situación y el equipo te atenderá pronto.'
      )
      .setColor(0x5865f2);

    await channel.send({
      content: `<@${interaction.user.id}> <@&${settings.supportRoleId}>`,
      embeds: [embed],
      components: [row],
    });

    await interaction.reply({
      content: `¡Tu ticket fue creado correctamente! <#${channel.id}>`,
      ephemeral: true,
    });
    return;
  }

  if (interaction.customId === 'close_ticket') {
    await interaction.reply({
      content: `Ticket cerrado por <@${interaction.user.id}>.`,
    });

    await closeTicket(interaction.channel, interaction.user, settings);
  }
}

async function closeTicket(channel, closedBy, settings) {
  const messages = await channel.messages.fetch({ limit: 100 }).catch(() => null);

  const lines = messages
    ? [...messages.values()].reverse().map(m =>
        `[${m.createdAt.toISOString()}] ${m.author.tag}: ${m.content || ''}`
      )
    : ['Registro no disponible'];

  const owner = Object.entries(settings.open)
    .find(([, id]) => id === channel.id)?.[0];

  if (owner) delete settings.open[owner];

  await save();

  if (settings.logChannelId) {
    const log = channel.guild.channels.cache.get(settings.logChannelId);

    if (log) {
      const note = canReadMessages ? '' : `${NO_CONTENT_NOTE}\n`;

      const file = new AttachmentBuilder(
        Buffer.from(note + lines.join('\n'), 'utf8'),
        { name: `${channel.name}.txt` }
      );

      await log.send({
        embeds: [
          new EmbedBuilder()
            .setTitle(`Ticket cerrado: ${channel.name}`)
            .setDescription(
              `Abierto por: ${owner ? `<@${owner}>` : 'Desconocido'}\n` +
              `Cerrado por: <@${closedBy.id}>`
            )
            .setColor(0xed4245)
            .setTimestamp(),
        ],
        files: [file],
      }).catch(err => console.error(err));
    }
  }

  setTimeout(() => {
    channel.delete('Ticket cerrado').catch(() => {});
  }, 5000);
      }
            
