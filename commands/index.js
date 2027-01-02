const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  MessageFlags,
  ChannelType,
  EmbedBuilder
} = require("discord.js");
const fs = require("node:fs");
const path = require("node:path");

const dbPath = path.join(__dirname, "../database/warnings.json");
function readWarnings() {
  try { return JSON.parse(fs.readFileSync(dbPath, "utf8")); }
  catch { return {}; }
}
function writeWarnings(data) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  fs.writeFileSync(dbPath, JSON.stringify(data, null, 2));
}
async function canActOn(interaction, member) {
  if (!member || member.id === interaction.user.id || member.id === interaction.guild.ownerId) return false;
  const moderator = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
  if (!moderator) return false;
  if (interaction.user.id !== interaction.guild.ownerId &&
      moderator.roles.highest.comparePositionTo(member.roles.highest) <= 0) return false;
  return member.manageable;
}
function done(text, ephemeral = true) {
  return { content: text, ephemeral };
}
const commands = [];

// 1. /ban — find a server member by exact Discord username
commands.push({
  data: new SlashCommandBuilder().setName("ban").setDescription("Ban a server member by their exact username.")
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addStringOption(o => o.setName("username").setDescription("Exact Discord username (not display name)").setRequired(true).setMaxLength(32)),
  async execute(i) {
    const username = i.options.getString("username").trim();
    if (!username) return i.reply(done("Enter the member's exact Discord username."));
    if (username.includes("#")) return i.reply(done("Use the current username without a discriminator (for example, username)."));

    const matches = await i.guild.members.search({ query: username, limit: 100 }).catch(() => null);
    if (!matches) return i.reply(done("I couldn't search this server's members. Check Opal's access and try again."));

    const exactMatches = [...matches.values()].filter(member =>
      member.user.username.toLowerCase() === username.toLowerCase()
    );
    if (exactMatches.length === 0) {
      return i.reply(done("No server member with that exact username was found. Display names are not searchable by this command."));
    }
    if (exactMatches.length > 1) {
      return i.reply(done("More than one member matched that username. Use a unique username or a user-ID-based command instead."));
    }

    const member = exactMatches[0];
    if (member.id === i.user.id || member.id === i.client.user.id || !(await canActOn(i, member))) {
      return i.reply(done("That member cannot be banned due to self-targeting or role hierarchy."));
    }

    const botMember = await i.guild.members.fetchMe().catch(() => null);
    if (!botMember?.permissions.has(PermissionFlagsBits.BanMembers) || !member.bannable) {
      return i.reply(done("Opal needs Ban Members permission and a role hierarchy high enough to ban that member."));
    }

    await i.guild.members.ban(member.id, { reason: `Banned by ${i.user.tag} using username lookup` });
    return i.reply(done(`🔨 Banned **${member.user.tag}** (username: ${member.user.username}).`, false));
  }
});

// 2. /kick
commands.push({
  data: new SlashCommandBuilder().setName("kick").setDescription("Kick a member from this server.")
    .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
    .addUserOption(o => o.setName("user").setDescription("Member to kick").setRequired(true))
    .addStringOption(o => o.setName("reason").setDescription("Reason for the kick").setMaxLength(500)),
  async execute(i) {
    const user = i.options.getUser("user");
    const member = await i.guild.members.fetch(user.id).catch(() => null);
    if (!member) return i.reply(done("That user is not a member of this server."));
    if (!(await canActOn(i, member)) || !member.kickable) return i.reply(done("I cannot kick that member. Check role hierarchy."));
    const reason = i.options.getString("reason") || "No reason provided";
    await member.kick(`${reason} | Moderator: ${i.user.tag}`);
    return i.reply(done(`👢 Kicked **${user.tag}**. Reason: ${reason}`, false));
  }
});

// 3. /timeout
commands.push({
  data: new SlashCommandBuilder().setName("timeout").setDescription("Temporarily timeout a member.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(o => o.setName("user").setDescription("Member to timeout").setRequired(true))
    .addIntegerOption(o => o.setName("minutes").setDescription("Duration, 1–40320 minutes").setMinValue(1).setMaxValue(40320).setRequired(true))
    .addStringOption(o => o.setName("reason").setDescription("Reason").setMaxLength(500)),
  async execute(i) {
    const member = await i.guild.members.fetch(i.options.getUser("user").id).catch(() => null);
    if (!member) return i.reply(done("Member not found."));
    if (!(await canActOn(i, member)) || !member.moderatable) return i.reply(done("I cannot timeout that member. Check role hierarchy."));
    const minutes = i.options.getInteger("minutes");
    const reason = i.options.getString("reason") || "No reason provided";
    await member.timeout(minutes * 60000, `${reason} | Moderator: ${i.user.tag}`);
    return i.reply(done(`⏱️ Timed out **${member.user.tag}** for ${minutes} minute(s). Reason: ${reason}`, false));
  }
});

// 4. /untimeout
commands.push({
  data: new SlashCommandBuilder().setName("untimeout").setDescription("Remove a member's timeout.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(o => o.setName("user").setDescription("Member to untimeout").setRequired(true))
    .addStringOption(o => o.setName("reason").setDescription("Reason").setMaxLength(500)),
  async execute(i) {
    const member = await i.guild.members.fetch(i.options.getUser("user").id).catch(() => null);
    if (!member) return i.reply(done("Member not found."));
    if (!(await canActOn(i, member)) || !member.moderatable) return i.reply(done("I cannot modify that member's timeout."));
    await member.timeout(null, i.options.getString("reason") || `Timeout removed by ${i.user.tag}`);
    return i.reply(done(`Timeout removed for **${member.user.tag}**.`, false));
  }
});

// 5. /warn
commands.push({
  data: new SlashCommandBuilder().setName("warn").setDescription("Record a warning for a member.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(o => o.setName("user").setDescription("Member to warn").setRequired(true))
    .addStringOption(o => o.setName("reason").setDescription("Warning reason").setRequired(true).setMaxLength(500)),
  async execute(i) {
    const user = i.options.getUser("user");
    if (user.bot || user.id === i.user.id) return i.reply(done("You cannot warn that user."));
    const db = readWarnings();
    db[i.guild.id] ??= {};
    db[i.guild.id][user.id] ??= [];
    db[i.guild.id][user.id].push({ reason: i.options.getString("reason"), moderator: i.user.id, at: Date.now() });
    writeWarnings(db);
    return i.reply(done(`⚠️ Warned **${user.tag}**. They now have ${db[i.guild.id][user.id].length} recorded warning(s). Reason: ${i.options.getString("reason")}`, false));
  }
});

// 6. /warnings
commands.push({
  data: new SlashCommandBuilder().setName("warnings").setDescription("View a member's recorded warnings.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(o => o.setName("user").setDescription("Member to inspect").setRequired(true)),
  async execute(i) {
    const user = i.options.getUser("user");
    const entries = readWarnings()[i.guild.id]?.[user.id] || [];
    if (!entries.length) return i.reply(done(`**${user.tag}** has no recorded warnings.`));
    const lines = entries.slice(-10).map((w, n) => `**${n + 1}.** ${w.reason}\nModerator: <@${w.moderator}> · <t:${Math.floor(w.at / 1000)}:R>`);
    return i.reply(done(`Warnings for **${user.tag}** (${entries.length} total)\n\n${lines.join("\n\n")}`));
  }
});

// 7. /clearwarnings
commands.push({
  data: new SlashCommandBuilder().setName("clearwarnings").setDescription("Clear all recorded warnings for a member.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(o => o.setName("user").setDescription("Member whose warnings will be cleared").setRequired(true)),
  async execute(i) {
    const user = i.options.getUser("user");
    const db = readWarnings();
    const count = db[i.guild.id]?.[user.id]?.length || 0;
    if (db[i.guild.id]) delete db[i.guild.id][user.id];
    writeWarnings(db);
    return i.reply(done(`Cleared ${count} warning(s) for **${user.tag}**.`, false));
  }
});

// 8. /purge — delete only Opal's messages; bot owners only
commands.push({
  data: new SlashCommandBuilder()
    .setName("purge")
    .setDescription("Delete Opal's own messages from this channel.")
    .setDefaultMemberPermissions(null),
  async execute(i) {
    const OWNER_IDS = ["1472469553018830859", "1585164363298377839"];
    if (!OWNER_IDS.includes(i.user.id)) {
      return i.reply(done("Only Opal's bot owners can use this command."));
    }
    if (!i.guild || !i.channel?.isTextBased() || !i.channel.messages?.fetch) {
      return i.reply(done("This command only works in a server text channel."));
    }

    const botMember = await i.guild.members.fetchMe().catch(() => null);
    if (!botMember?.permissionsIn(i.channel).has(PermissionFlagsBits.ManageMessages)) {
      return i.reply(done("Opal needs the Manage Messages permission in this channel."));
    }

    await i.deferReply({ flags: MessageFlags.Ephemeral });
    let before;
    let deleted = 0;

    try {
      while (true) {
        const page = await i.channel.messages.fetch({
          limit: 100,
          ...(before ? { before } : {})
        });
        if (!page.size) break;

        const ownMessages = [...page.values()].filter(message =>
          message.author.id === i.client.user.id
        );
        const recent = ownMessages.filter(message =>
          Date.now() - message.createdTimestamp < 14 * 24 * 60 * 60 * 1000
        );
        const old = ownMessages.filter(message =>
          Date.now() - message.createdTimestamp >= 14 * 24 * 60 * 60 * 1000
        );

        if (recent.length === 1) {
          await recent[0].delete().catch(() => null);
          if (recent[0].deleted) deleted++;
        } else if (recent.length > 1) {
          const removed = await i.channel.bulkDelete(recent, true);
          deleted += removed.size;
        }

        for (const message of old) {
          await message.delete().then(() => { deleted++; }).catch(() => {});
        }

        before = page.last().id;
        if (page.size < 100) break;
      }

      return i.editReply(`Finished. Deleted ${deleted} message(s) sent by Opal.`);
    } catch (error) {
      return i.editReply(`Purge stopped after deleting ${deleted} Opal message(s): ${error.message || "Discord rejected the request."}`);
    }
  }
});

// 9. /slowmode
commands.push({
  data: new SlashCommandBuilder().setName("slowmode").setDescription("Set this channel's slowmode.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addIntegerOption(o => o.setName("seconds").setDescription("0 to disable; maximum 21600").setMinValue(0).setMaxValue(21600).setRequired(true)),
  async execute(i) {
    if (!i.channel?.setRateLimitPerUser) return i.reply(done("Slowmode is not supported in this channel."));
    const seconds = i.options.getInteger("seconds");
    await i.channel.setRateLimitPerUser(seconds, `Changed by ${i.user.tag}`);
    return i.reply(done(seconds ? `Slowmode set to ${seconds} second(s).` : "Slowmode disabled.", false));
  }
});

// 10. /lock
commands.push({
  data: new SlashCommandBuilder().setName("lock").setDescription("Prevent the @everyone role from sending messages here.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),
  async execute(i) {
    if (!i.channel?.permissionOverwrites) return i.reply(done("This channel cannot be locked."));
    await i.channel.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: false }, { reason: `Locked by ${i.user.tag}` });
    return i.reply(done("🔒 Channel locked for @everyone.", false));
  }
});

// 11. /unlock
commands.push({
  data: new SlashCommandBuilder().setName("unlock").setDescription("Restore the @everyone send-message permission.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),
  async execute(i) {
    if (!i.channel?.permissionOverwrites) return i.reply(done("This channel cannot be unlocked."));
    await i.channel.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: null }, { reason: `Unlocked by ${i.user.tag}` });
    return i.reply(done("🔓 Channel unlocked; the channel now follows its inherited/default permissions.", false));
  }
});

// 12. /addrole
commands.push({
  data: new SlashCommandBuilder().setName("addrole").setDescription("Give a role to a member.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addUserOption(o => o.setName("user").setDescription("Member").setRequired(true))
    .addRoleOption(o => o.setName("role").setDescription("Role to add").setRequired(true)),
  async execute(i) {
    const member = await i.guild.members.fetch(i.options.getUser("user").id).catch(() => null);
    const role = i.options.getRole("role");
    if (!member) return i.reply(done("Member not found."));
    if (role.managed || role.position >= i.guild.members.me.roles.highest.position || !member.manageable)
      return i.reply(done("That role or member is above Opal's role hierarchy or is managed by an integration."));
    await member.roles.add(role, `Role added by ${i.user.tag}`);
    return i.reply(done(`Added **${role.name}** to **${member.user.tag}**.`, false));
  }
});

// 13. /removerole
commands.push({
  data: new SlashCommandBuilder().setName("removememberrole").setDescription("Remove a role from a member.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addUserOption(o => o.setName("user").setDescription("Member").setRequired(true))
    .addRoleOption(o => o.setName("role").setDescription("Role to remove").setRequired(true)),
  async execute(i) {
    const member = await i.guild.members.fetch(i.options.getUser("user").id).catch(() => null);
    const role = i.options.getRole("role");
    if (!member) return i.reply(done("Member not found."));
    if (role.managed || role.position >= i.guild.members.me.roles.highest.position || !member.manageable)
      return i.reply(done("That role or member is above Opal's role hierarchy or is managed by an integration."));
    await member.roles.remove(role, `Role removed by ${i.user.tag}`);
    return i.reply(done(`Removed **${role.name}** from **${member.user.tag}**.`, false));
  }
});

// 14. /nickname
commands.push({
  data: new SlashCommandBuilder().setName("nickname").setDescription("Change or reset a member's nickname.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageNicknames)
    .addUserOption(o => o.setName("user").setDescription("Member").setRequired(true))
    .addStringOption(o => o.setName("name").setDescription("New nickname; leave empty to reset").setMaxLength(32)),
  async execute(i) {
    const member = await i.guild.members.fetch(i.options.getUser("user").id).catch(() => null);
    if (!member) return i.reply(done("Member not found."));
    if (!member.manageable) return i.reply(done("I cannot change that member's nickname due to role hierarchy."));
    const name = i.options.getString("name");
    await member.setNickname(name, `Nickname changed by ${i.user.tag}`);
    return i.reply(done(name ? `Nickname changed to **${name}**.` : "Nickname reset.", false));
  }
});

// 15. /announce
commands.push({
  data: new SlashCommandBuilder().setName("announce").setDescription("Post an announcement in a channel.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addChannelOption(o => o.setName("channel").setDescription("Destination text channel").addChannelTypes(ChannelType.GuildText).setRequired(true))
    .addStringOption(o => o.setName("message").setDescription("Announcement text").setRequired(true).setMaxLength(1900)),
  async execute(i) {
    const channel = i.options.getChannel("channel");
    await channel.send({ content: i.options.getString("message"), allowedMentions: { parse: [] } });
    return i.reply(done(`Announcement posted in ${channel}.`, false));
  }
});

// 16. /poll
commands.push({
  data: new SlashCommandBuilder().setName("poll").setDescription("Create a simple yes/no poll.")
    .addStringOption(o => o.setName("question").setDescription("Poll question").setRequired(true).setMaxLength(250)),
  async execute(i) {
    const question = i.options.getString("question");
    const message = await i.reply({ content: `📊 **Poll:** ${question}\nReact with 👍 or 👎.\nStarted by ${i.user}.`, fetchReply: true, allowedMentions: { users: [i.user.id] } });
    await message.react("👍");
    await message.react("👎");
  }
});

// 17. /ping
commands.push({
  data: new SlashCommandBuilder().setName("ping").setDescription("Check Opal's connection latency."),
  async execute(i) {
    return i.reply(done(`🏓 WebSocket latency: ${i.client.ws.ping} ms`, true));
  }
});

// 18. /serverinfo
commands.push({
  data: new SlashCommandBuilder().setName("serverinfo").setDescription("Display information about this server."),
  async execute(i) {
    const g = i.guild;
    const owner = await g.fetchOwner().catch(() => null);
    const embed = new EmbedBuilder().setColor(0xA78BFA).setTitle(g.name);
    const icon = g.iconURL({ size: 256 });
    if (icon) embed.setThumbnail(icon);
    embed.addFields(
        { name: "Owner", value: owner ? owner.user.tag : "Unavailable", inline: true },
        { name: "Members", value: String(g.memberCount), inline: true },
        { name: "Channels", value: String(g.channels.cache.size), inline: true },
        { name: "Roles", value: String(g.roles.cache.size), inline: true },
        { name: "Created", value: `<t:${Math.floor(g.createdTimestamp / 1000)}:R>`, inline: true },
        { name: "Server ID", value: g.id, inline: true }
      ).setTimestamp();
    return i.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  }
});

// 19. /userinfo
commands.push({
  data: new SlashCommandBuilder().setName("userinfo").setDescription("Display information about a server member.")
    .addUserOption(o => o.setName("user").setDescription("User to inspect")),
  async execute(i) {
    const user = i.options.getUser("user") || i.user;
    const member = await i.guild.members.fetch(user.id).catch(() => null);
    const embed = new EmbedBuilder().setColor(0xA78BFA).setTitle(user.tag).setThumbnail(user.displayAvatarURL({ size: 256 }))
      .addFields(
        { name: "User ID", value: user.id, inline: true },
        { name: "Account created", value: `<t:${Math.floor(user.createdTimestamp / 1000)}:R>`, inline: true },
        { name: "Joined server", value: member?.joinedTimestamp ? `<t:${Math.floor(member.joinedTimestamp / 1000)}:R>` : "Not a member", inline: true },
        { name: "Bot account", value: user.bot ? "Yes" : "No", inline: true }
      ).setTimestamp();
    return i.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  }
});

// 20. /avatar
commands.push({
  data: new SlashCommandBuilder().setName("avatar").setDescription("Show a user's avatar.")
    .addUserOption(o => o.setName("user").setDescription("User whose avatar to show")),
  async execute(i) {
    const user = i.options.getUser("user") || i.user;
    const url = user.displayAvatarURL({ size: 1024, extension: "png" });
    const embed = new EmbedBuilder().setColor(0xA78BFA).setTitle(`${user.username}'s avatar`).setImage(url);
    return i.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  }
});

// 21. /roleinfo
commands.push({
  data: new SlashCommandBuilder().setName("roleinfo").setDescription("Display information about a server role.")
    .addRoleOption(o => o.setName("role").setDescription("Role to inspect").setRequired(true)),
  async execute(i) {
    const role = i.options.getRole("role");
    const embed = new EmbedBuilder().setColor(role.color || 0xA78BFA).setTitle(role.name)
      .addFields(
        { name: "Role ID", value: role.id, inline: true },
        { name: "Members", value: String(role.members.size), inline: true },
        { name: "Position", value: String(role.position), inline: true },
        { name: "Mentionable", value: role.mentionable ? "Yes" : "No", inline: true },
        { name: "Hoisted", value: role.hoist ? "Yes" : "No", inline: true }
      );
    return i.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  }
});

// 22. /channelinfo
commands.push({
  data: new SlashCommandBuilder().setName("channelinfo").setDescription("Display information about a channel.")
    .addChannelOption(o => o.setName("channel").setDescription("Channel to inspect")),
  async execute(i) {
    const channel = i.options.getChannel("channel") || i.channel;
    const embed = new EmbedBuilder().setColor(0xA78BFA).setTitle(channel.name || "Channel")
      .addFields(
        { name: "Channel ID", value: channel.id, inline: true },
        { name: "Type", value: String(channel.type), inline: true },
        { name: "Created", value: `<t:${Math.floor(channel.createdTimestamp / 1000)}:R>`, inline: true }
      );
    return i.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  }
});

// 23. /botinfo
commands.push({
  data: new SlashCommandBuilder().setName("botinfo").setDescription("Display information about Opal."),
  async execute(i) {
    const client = i.client;
    const embed = new EmbedBuilder().setColor(0xA78BFA).setTitle("Opal")
      .setDescription("A modular Discord administration bot.")
      .addFields(
        { name: "Servers (cached)", value: String(client.guilds.cache.size), inline: true },
        { name: "Commands", value: String(client.commands.size), inline: true },
        { name: "Library", value: "discord.js v14", inline: true },
        { name: "Uptime", value: `${Math.floor(client.uptime / 60000)} minutes`, inline: true }
      ).setTimestamp();
    return i.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  }
});

// 24. /say
commands.push({
  data: new SlashCommandBuilder().setName("say").setDescription("Send a message as Opal.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addStringOption(o => o.setName("message").setDescription("Message to send").setRequired(true).setMaxLength(1900)),
  async execute(i) {
    const content = i.options.getString("message");
    await i.reply({ content: "Message sent.", flags: MessageFlags.Ephemeral });
    await i.channel.send({ content, allowedMentions: { parse: [] } });
  }
});

// 25. /help
commands.push({
  data: new SlashCommandBuilder().setName("help").setDescription("Show Opal's command list."),
  async execute(i) {
    const embed = new EmbedBuilder().setColor(0xA78BFA).setTitle("Opal Commands")
      .setDescription("54 commands for server administration, moderation, and information.")
      .addFields(
        { name: "Moderation", value: "`/ban` · `/kick` · `/timeout` · `/untimeout` · `/warn` · `/warnings` · `/clearwarnings` · `/purge`" },
        { name: "Channel & roles", value: "`/slowmode` · `/lock` · `/unlock` · `/addrole` · `/removerole` · `/nickname`" },
        { name: "Community", value: "`/announce` · `/poll` · `/say`" },
        { name: "Information", value: "`/ping` · `/serverinfo` · `/userinfo` · `/avatar` · `/roleinfo` · `/channelinfo` · `/botinfo` · `/membercount` · `/emojiinfo` · `/help`" },
        { name: "Advanced moderation", value: "`/unban` · `/crossunban` · `/banlist` · `/softban` · `/modnote` · `/modnotes` · `/clearmodnotes`" },
        { name: "Role management", value: "`/rolescan` · `.crossarole` · `/rolecreate` · `/roledelete` · `/rolecolor` · `/rolehoist` · `/rolementionable`" },
        { name: "Channel & server setup", value: "`/channelcreate` · `/channeldelete` · `/channelrename` · `/channeltopic` · `/channelclone` · `/categorycreate` · `/pin` · `/unpin` · `/threadcreate` · `/invite` · `/verification` · `/notifications`" }
      ).setFooter({ text: "Opal Administration" });
    return i.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  }
});

commands.push(...require("./extra"));

module.exports = commands;