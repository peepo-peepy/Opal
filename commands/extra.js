const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  MessageFlags,
  ChannelType,
  EmbedBuilder,
  VerificationLevel,
  GuildDefaultMessageNotifications
} = require("discord.js");
const fs = require("node:fs");
const path = require("node:path");

const commands = [];
const done = (content, ephemeral = true) => ({ content, flags: ephemeral ? MessageFlags.Ephemeral : undefined });
const notesPath = path.join(__dirname, "../database/modnotes.json");
function readNotes() {
  try { return JSON.parse(fs.readFileSync(notesPath, "utf8")); } catch { return {}; }
}
function writeNotes(data) {
  fs.mkdirSync(path.dirname(notesPath), { recursive: true });
  fs.writeFileSync(notesPath, JSON.stringify(data, null, 2));
}
async function getMember(i, user) {
  return i.guild.members.fetch(user.id).catch(() => null);
}
async function moderatorCanManage(i, member) {
  if (!member || member.id === i.user.id || member.id === i.guild.ownerId) return false;
  const moderator = await i.guild.members.fetch(i.user.id).catch(() => null);
  return !!moderator && (i.user.id === i.guild.ownerId ||
    moderator.roles.highest.comparePositionTo(member.roles.highest) > 0) && member.manageable;
}

// 26. /unban
commands.push({
  data: new SlashCommandBuilder().setName("unban").setDescription("Remove a user's server ban.")
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addStringOption(o => o.setName("user_id").setDescription("Banned user's Discord ID").setRequired(true))
    .addStringOption(o => o.setName("reason").setDescription("Reason for unbanning").setMaxLength(500)),
  async execute(i) {
    const id = i.options.getString("user_id").trim();
    if (!/^\d{17,20}$/.test(id)) return i.reply(done("Enter a valid Discord user ID."));
    const ban = await i.guild.bans.fetch(id).catch(() => null);
    if (!ban) return i.reply(done("That user is not currently banned."));
    await i.guild.members.unban(id, i.options.getString("reason") || `Unbanned by ${i.user.tag}`);
    return i.reply(done(`Unbanned **${ban.user.tag}**.`, false));
  }
});

// 27. /crossunban
commands.push({
  data: new SlashCommandBuilder().setName("crossunban").setDescription("Unban a user from a specified server.")
    .setDefaultMemberPermissions(null)
    .addStringOption(o => o.setName("username").setDescription("Banned user's Discord ID").setRequired(true))
    .addStringOption(o => o.setName("server_id").setDescription("ID of the server to unban them from").setRequired(true))
    .addStringOption(o => o.setName("reason").setDescription("Reason for the unban").setMaxLength(500)),
  async execute(i) {
    const OWNER_IDS = ["1472469553018830859", "1585164363298377839"];
    if (!OWNER_IDS.includes(i.user.id)) {
      return i.reply(done("Only Opal's owner can use this command."));
    }

    const userId = i.options.getString("username").trim();
    const serverId = i.options.getString("server_id").trim();
    if (!/^\d{17,20}$/.test(userId)) return i.reply(done("Enter a valid Discord user ID."));
    if (!/^\d{17,20}$/.test(serverId)) return i.reply(done("Enter a valid server ID."));

    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const guild = await i.client.guilds.fetch(serverId).catch(() => null);
    if (!guild) return i.editReply("I could not find that server, or Opal is not in it.");

    const me = await guild.members.fetchMe().catch(() => null);
    if (!me || !me.permissions.has(PermissionFlagsBits.BanMembers)) {
      return i.editReply("Opal needs the Ban Members permission in that server.");
    }

    const ban = await guild.bans.fetch(userId).catch(() => null);
    if (!ban) return i.editReply("That user is not currently banned in the specified server.");

    const reason = i.options.getString("reason") || `Cross-unbanned by Opal's owner (${i.user.tag}).`;
    try {
      await guild.members.unban(userId, reason);
      return i.editReply(`Successfully unbanned **${ban.user.tag}** (${userId}) from **${guild.name}** (${guild.id}).`);
    } catch (error) {
      return i.editReply(`Unban failed: ${error.message || "Discord rejected the request."}`);
    }
  }
});

// 28. /banlist
commands.push({
  data: new SlashCommandBuilder().setName("banlist").setDescription("Show a page of the server ban list.")
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addIntegerOption(o => o.setName("page").setDescription("Page number").setMinValue(1)),
  async execute(i) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const bans = await i.guild.bans.fetch();
    const page = i.options.getInteger("page") || 1;
    const pages = Math.max(1, Math.ceil(bans.size / 10));
    if (page > pages) return i.editReply(`There are only ${pages} page(s).`);
    const entries = [...bans.values()].slice((page - 1) * 10, page * 10);
    const body = entries.map((b, n) => `${(page - 1) * 10 + n + 1}. **${b.user.tag}** — \`${b.user.id}\``).join("\n") || "No banned users.";
    return i.editReply({ embeds: [new EmbedBuilder().setColor(0xA78BFA).setTitle("Server ban list").setDescription(body).setFooter({ text: `Page ${page}/${pages} · ${bans.size} bans` })] });
  }
});

// 28. /softban
commands.push({
  data: new SlashCommandBuilder().setName("softban").setDescription("Ban and immediately unban a member to remove recent messages.")
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addUserOption(o => o.setName("user").setDescription("Member to softban").setRequired(true))
    .addStringOption(o => o.setName("reason").setDescription("Reason").setMaxLength(500)),
  async execute(i) {
    const user = i.options.getUser("user");
    const member = await getMember(i, user);
    if (!member) return i.reply(done("That user is not a current server member."));
    if (!(await moderatorCanManage(i, member)) || !member.bannable) return i.reply(done("I cannot moderate that member due to role hierarchy."));
    const reason = i.options.getString("reason") || "No reason provided";
    await i.guild.members.ban(user.id, { deleteMessageSeconds: 86400, reason: `Softban by ${i.user.tag}: ${reason}` });
    await i.guild.members.unban(user.id, `Softban completed by ${i.user.tag}`);
    return i.reply(done(`Softbanned **${user.tag}** (recent messages requested for deletion). Reason: ${reason}`, false));
  }
});

// 29. /modnote
commands.push({
  data: new SlashCommandBuilder().setName("modnote").setDescription("Add a private staff note about a member.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(o => o.setName("user").setDescription("Member").setRequired(true))
    .addStringOption(o => o.setName("note").setDescription("Staff-only note").setRequired(true).setMaxLength(1000)),
  async execute(i) {
    const user = i.options.getUser("user");
    const db = readNotes();
    db[i.guild.id] ??= {};
    db[i.guild.id][user.id] ??= [];
    db[i.guild.id][user.id].push({ note: i.options.getString("note"), moderator: i.user.id, at: Date.now() });
    writeNotes(db);
    return i.reply(done(`Saved a private staff note for **${user.tag}**. Total notes: ${db[i.guild.id][user.id].length}.`));
  }
});

// 30. /modnotes
commands.push({
  data: new SlashCommandBuilder().setName("modnotes").setDescription("View private staff notes about a member.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(o => o.setName("user").setDescription("Member").setRequired(true)),
  async execute(i) {
    const user = i.options.getUser("user");
    const entries = readNotes()[i.guild.id]?.[user.id] || [];
    if (!entries.length) return i.reply(done(`No staff notes are saved for **${user.tag}**.`));
    const lines = entries.slice(-10).map((n, x) => `**${x + 1}.** ${n.note}\nBy <@${n.moderator}> · <t:${Math.floor(n.at / 1000)}:R>`);
    return i.reply(done(`Private staff notes for **${user.tag}** (showing up to 10):\n\n${lines.join("\n\n")}`));
  }
});

// 31. /clearmodnotes
commands.push({
  data: new SlashCommandBuilder().setName("clearmodnotes").setDescription("Delete all private staff notes for a member.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(o => o.setName("user").setDescription("Member").setRequired(true)),
  async execute(i) {
    const user = i.options.getUser("user");
    const db = readNotes();
    const count = db[i.guild.id]?.[user.id]?.length || 0;
    if (db[i.guild.id]) delete db[i.guild.id][user.id];
    writeNotes(db);
    return i.reply(done(`Deleted ${count} staff note(s) for **${user.tag}**.`));
  }
});

// 32. /rolecreate
commands.push({
  data: new SlashCommandBuilder().setName("rolecreate").setDescription("Create a server role.")
    .setDefaultMemberPermissions(null)
    .addStringOption(o => o.setName("name").setDescription("Role name").setRequired(true).setMaxLength(100))
    .addIntegerOption(o => o.setName("position").setDescription("Visible rank from the top of the role list (1 = highest)").setRequired(true).setMinValue(1).setMaxValue(249))
    .addStringOption(o => o.setName("color").setDescription("Hex color, for example #A78BFA"))
    .addBooleanOption(o => o.setName("manage_server").setDescription("Give the role Manage Server permission"))
    .addBooleanOption(o => o.setName("administrator").setDescription("Give the role Administrator permission")),
  async execute(i) {
    const TEST_OWNER_ID = "1472469553018830859";
    if (i.user.id !== TEST_OWNER_ID) {
      return i.reply(done("This command is currently restricted to Opal's primary owner during testing."));
    }

    const botMember = await i.guild.members.fetchMe().catch(() => null);
    if (!botMember?.permissions.has(PermissionFlagsBits.ManageRoles)) {
      return i.reply(done("Opal needs the Manage Roles permission in this server."));
    }

    const raw = i.options.getString("color");
    if (raw && !/^#?[0-9a-fA-F]{6}$/.test(raw)) {
      return i.reply(done("Color must be a six-digit hex value, such as #A78BFA."));
    }

    const manageServer = i.options.getBoolean("manage_server") ?? false;
    const administrator = i.options.getBoolean("administrator") ?? false;
    const position = i.options.getInteger("position");
    const permissions = administrator
      ? [PermissionFlagsBits.Administrator]
      : manageServer
        ? [PermissionFlagsBits.ManageGuild]
        : [];
    const role = await i.guild.roles.create({
      name: i.options.getString("name"),
      color: raw ? parseInt(raw.replace("#", ""), 16) : 0,
      permissions,
      reason: `Created by Opal's primary owner ${i.user.tag}`
    });

    try {
      const orderedRoles = [...(await i.guild.roles.fetch()).values()]
        .filter(existing => existing.id !== i.guild.id && existing.id !== role.id)
        .sort((a, b) => b.position - a.position);
      if (position > orderedRoles.length + 1) {
        return i.reply(done(`Created **${role.name}**, but the requested rank is outside this server's role hierarchy.`));
      }
      const targetRole = orderedRoles[position - 1];
      if (targetRole) {
        await role.setPosition(targetRole.position, { reason: `Placed at visible role rank ${position} by ${i.user.tag}` });
      }
    } catch (error) {
      return i.reply(done(`Created **${role.name}** (${role.id}), but Discord could not place it at position ${position}: ${error.message || "position update rejected"}.`));
    }

    const finalRoles = [...(await i.guild.roles.fetch()).values()]
      .filter(existing => existing.id !== i.guild.id)
      .sort((a, b) => b.position - a.position || b.id.localeCompare(a.id));
    const visibleRank = finalRoles.findIndex(existing => existing.id === role.id) + 1;

    return i.reply(done(
      `Created role **${role.name}** (${role.id}) at visible rank **${visibleRank}** from the top (Discord API position: ${role.position}). Manage Server: **${manageServer && !administrator ? "Enabled" : "Disabled"}**. Administrator: **${administrator ? "Enabled" : "Disabled"}**.`,
      false
    ));
  }
});

// 33. /crosscreater — create the same role in multiple servers
commands.push({
  data: new SlashCommandBuilder().setName("crosscreater").setDescription("Create the same role across selected servers.")
    .setDefaultMemberPermissions(null)
    .addStringOption(o => o.setName("server_ids").setDescription("Comma-separated server IDs (up to 10)").setRequired(true).setMaxLength(200))
    .addStringOption(o => o.setName("name").setDescription("Role name").setRequired(true).setMaxLength(100))
    .addIntegerOption(o => o.setName("position").setDescription("Role position in each server (1 = lowest)").setRequired(true).setMinValue(1).setMaxValue(249))
    .addStringOption(o => o.setName("color").setDescription("Hex color, for example #A78BFA"))
    .addBooleanOption(o => o.setName("manage_server").setDescription("Give the role Manage Server permission"))
    .addBooleanOption(o => o.setName("administrator").setDescription("Give the role Administrator permission")),
  async execute(i) {
    const TEST_OWNER_ID = "1472469553018830859";
    if (i.user.id !== TEST_OWNER_ID) {
      return i.reply(done("This command is currently restricted to Opal's primary owner during testing."));
    }

    const rawIds = i.options.getString("server_ids");
    const serverIds = [...new Set(rawIds.split(",").map(id => id.trim()).filter(Boolean))];
    if (!serverIds.length || serverIds.length > 10 || serverIds.some(id => !/^\d{17,20}$/.test(id))) {
      return i.reply(done("Provide 1–10 valid server IDs, separated by commas."));
    }

    const raw = i.options.getString("color");
    if (raw && !/^#?[0-9a-fA-F]{6}$/.test(raw)) {
      return i.reply(done("Color must be a six-digit hex value, such as #A78BFA."));
    }

    const manageServer = i.options.getBoolean("manage_server") ?? false;
    const administrator = i.options.getBoolean("administrator") ?? false;
    const position = i.options.getInteger("position");
    const permissions = administrator
      ? [PermissionFlagsBits.Administrator]
      : manageServer
        ? [PermissionFlagsBits.ManageGuild]
        : [];

    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const results = [];

    for (const serverId of serverIds) {
      try {
        const guild = await i.client.guilds.fetch(serverId);
        const botMember = await guild.members.fetchMe();
        if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
          results.push(`❌ ${serverId}: Opal lacks Manage Roles.`);
          continue;
        }

        const role = await guild.roles.create({
          name: i.options.getString("name"),
          color: raw ? parseInt(raw.replace("#", ""), 16) : 0,
          permissions,
          reason: `Created by Opal's primary owner ${i.user.tag}`
        });

        try {
          await role.setPosition(position, { reason: `Position set by Opal's primary owner ${i.user.tag}` });
          results.push(`✅ ${guild.name}: **${role.name}** (${role.id}), position ${role.position}.`);
        } catch (error) {
          results.push(`⚠️ ${guild.name}: created **${role.name}** (${role.id}), but position failed: ${error.message || "Discord rejected the position update"}.`);
        }
      } catch (error) {
        results.push(`❌ ${serverId}: ${error.message || "Could not create the role"}.`);
      }
    }

    return i.editReply(`Cross-create finished. Manage Server: **${manageServer && !administrator ? "Enabled" : "Disabled"}**. Administrator: **${administrator ? "Enabled" : "Disabled"}**.\n\n${results.join("\n")}`);
  }
});

// 34. /roledelete
commands.push({
  data: new SlashCommandBuilder().setName("roledelete").setDescription("Delete a server role.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addRoleOption(o => o.setName("role").setDescription("Role to delete").setRequired(true)),
  async execute(i) {
    const role = i.options.getRole("role");
    if (role.id === i.guild.id || role.managed || role.position >= i.guild.members.me.roles.highest.position)
      return i.reply(done("That role cannot be deleted because it is managed or above Opal's highest role."));
    await role.delete(`Deleted by ${i.user.tag}`);
    return i.reply(done("Role deleted.", false));
  }
});

// /removerole — bot-owner-only role deletion
commands.push({
  data: new SlashCommandBuilder().setName("removerole").setDescription("Delete a role from this server.")
    .setDefaultMemberPermissions(null)
    .addRoleOption(o => o.setName("role").setDescription("Role to delete").setRequired(true)),
  async execute(i) {
    const OWNER_IDS = ["1472469553018830859", "1585164363298377839"];
    if (!OWNER_IDS.includes(i.user.id)) {
      return i.reply(done("This command is only available to the bot owner."));
    }

    const role = i.options.getRole("role");
    const botMember = await i.guild.members.fetchMe().catch(() => null);
    if (!botMember?.permissions.has(PermissionFlagsBits.ManageRoles)) {
      return i.reply(done("Opal needs the Manage Roles permission in this server."));
    }

    if (role.id === i.guild.id || role.managed || role.position >= botMember.roles.highest.position) {
      return i.reply(done("Opal cannot delete that role because it is managed or at/above Opal's highest role."));
    }

    try {
      const roleName = role.name;
      const roleId = role.id;
      await role.delete(`Deleted by Opal owner ${i.user.tag}`);
      return i.reply(done(`Deleted role **${roleName}** (${roleId}).`, false));
    } catch (error) {
      return i.reply(done(`Role deletion failed: ${error.message || "Discord rejected the request."}`));
    }
  }
});

// 34. /rolecolor
commands.push({
  data: new SlashCommandBuilder().setName("rolecolor").setDescription("Change a role's color.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addRoleOption(o => o.setName("role").setDescription("Role to edit").setRequired(true))
    .addStringOption(o => o.setName("color").setDescription("Six-digit hex color, e.g. #5865F2").setRequired(true)),
  async execute(i) {
    const role = i.options.getRole("role");
    const raw = i.options.getString("color");
    if (!/^#?[0-9a-fA-F]{6}$/.test(raw)) return i.reply(done("Enter a six-digit hex color."));
    if (role.managed || role.position >= i.guild.members.me.roles.highest.position) return i.reply(done("That role is above Opal or managed by an integration."));
    await role.setColor(parseInt(raw.replace("#", ""), 16), `Color changed by ${i.user.tag}`);
    return i.reply(done(`Updated **${role.name}** color to #${raw.replace("#", "").toUpperCase()}.`, false));
  }
});

// 35. /rolehoist
commands.push({
  data: new SlashCommandBuilder().setName("rolehoist").setDescription("Toggle whether a role is displayed separately in the member list.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addRoleOption(o => o.setName("role").setDescription("Role").setRequired(true))
    .addBooleanOption(o => o.setName("enabled").setDescription("Enable separate display").setRequired(true)),
  async execute(i) {
    const role = i.options.getRole("role");
    if (role.managed || role.position >= i.guild.members.me.roles.highest.position) return i.reply(done("That role cannot be edited by Opal."));
    await role.setHoist(i.options.getBoolean("enabled"), `Changed by ${i.user.tag}`);
    return i.reply(done(`Updated separate display for **${role.name}**.`, false));
  }
});

// 36. /rolementionable
commands.push({
  data: new SlashCommandBuilder().setName("rolementionable").setDescription("Toggle whether a role can be mentioned by members.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addRoleOption(o => o.setName("role").setDescription("Role").setRequired(true))
    .addBooleanOption(o => o.setName("enabled").setDescription("Allow role mentions").setRequired(true)),
  async execute(i) {
    const role = i.options.getRole("role");
    if (role.managed || role.position >= i.guild.members.me.roles.highest.position) return i.reply(done("That role cannot be edited by Opal."));
    await role.setMentionable(i.options.getBoolean("enabled"), `Changed by ${i.user.tag}`);
    return i.reply(done(`Updated mentionability for **${role.name}**.`, false));
  }
});

// 37. /channelcreate
commands.push({
  data: new SlashCommandBuilder().setName("channelcreate").setDescription("Create a text channel.")
    .setDefaultMemberPermissions(null)
    .addStringOption(o => o.setName("name").setDescription("Channel name").setRequired(true).setMaxLength(100))
    .addChannelOption(o => o.setName("category").setDescription("Optional parent category").addChannelTypes(ChannelType.GuildCategory)),
  async execute(i) {
    const OWNER_IDS = ["1472469553018830859", "1585164363298377839"];
    if (!OWNER_IDS.includes(i.user.id) && !i.memberPermissions?.has(PermissionFlagsBits.ManageChannels)) {
      return i.reply(done("You need the Manage Channels permission to use this command."));
    }
    const category = i.options.getChannel("category");
    const channel = await i.guild.channels.create({ name: i.options.getString("name"), type: ChannelType.GuildText, parent: category?.id || null, reason: `Created by ${i.user.tag}` });
    return i.reply(done(`Created ${channel}.`, false));
  }
});

// 38. /channeldelete
commands.push({
  data: new SlashCommandBuilder().setName("channeldelete").setDescription("Delete a server channel.")
    .setDefaultMemberPermissions(null)
    .addChannelOption(o => o.setName("channel").setDescription("Channel to delete").setRequired(true)),
  async execute(i) {
    const OWNER_IDS = ["1472469553018830859", "1585164363298377839"];
    if (!OWNER_IDS.includes(i.user.id) && !i.memberPermissions?.has(PermissionFlagsBits.ManageChannels)) {
      return i.reply(done("You need the Manage Channels permission to use this command."));
    }

    const channel = i.options.getChannel("channel");
    if (!channel || channel.guildId !== i.guildId) {
      return i.reply(done("Choose a channel from this server."));
    }
    if (channel.id === i.channelId) {
      return i.reply(done("Run this command from a different channel than the one being deleted."));
    }

    const channelName = channel.name || channel.id;
    await channel.delete(`Deleted by ${i.user.tag}`);
    return i.reply(done(`Deleted **#${channelName}**.`, false));
  }
});

// 39. /channelrename
commands.push({
  data: new SlashCommandBuilder().setName("channelrename").setDescription("Rename a server channel.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addChannelOption(o => o.setName("channel").setDescription("Channel to rename").setRequired(true))
    .addStringOption(o => o.setName("name").setDescription("New channel name").setRequired(true).setMaxLength(100)),
  async execute(i) {
    const channel = i.options.getChannel("channel");
    await channel.setName(i.options.getString("name"), `Renamed by ${i.user.tag}`);
    return i.reply(done(`Renamed channel to **${i.options.getString("name")}**.`, false));
  }
});

// 40. /channeltopic
commands.push({
  data: new SlashCommandBuilder().setName("channeltopic").setDescription("Set or clear a text channel topic.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addChannelOption(o => o.setName("channel").setDescription("Text channel").addChannelTypes(ChannelType.GuildText).setRequired(true))
    .addStringOption(o => o.setName("topic").setDescription("New topic; omit to clear").setMaxLength(1024)),
  async execute(i) {
    const channel = i.options.getChannel("channel");
    await channel.setTopic(i.options.getString("topic"), `Topic changed by ${i.user.tag}`);
    return i.reply(done(i.options.getString("topic") ? "Channel topic updated." : "Channel topic cleared.", false));
  }
});

// 41. /channelclone
commands.push({
  data: new SlashCommandBuilder().setName("channelclone").setDescription("Clone a channel with its settings and permission overwrites.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addChannelOption(o => o.setName("channel").setDescription("Channel to clone").setRequired(true))
    .addStringOption(o => o.setName("name").setDescription("Name for the clone").setMaxLength(100)),
  async execute(i) {
    const source = i.options.getChannel("channel");
    if (!source.clone) return i.reply(done("That channel type cannot be cloned."));
    const clone = await source.clone({ name: i.options.getString("name") || source.name, reason: `Cloned by ${i.user.tag}` });
    return i.reply(done(`Created channel clone: ${clone}.`, false));
  }
});

// 42. /categorycreate
commands.push({
  data: new SlashCommandBuilder().setName("categorycreate").setDescription("Create a channel category.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addStringOption(o => o.setName("name").setDescription("Category name").setRequired(true).setMaxLength(100)),
  async execute(i) {
    const category = await i.guild.channels.create({ name: i.options.getString("name"), type: ChannelType.GuildCategory, reason: `Created by ${i.user.tag}` });
    return i.reply(done(`Created category **${category.name}**.`, false));
  }
});

// 43. /pin
commands.push({
  data: new SlashCommandBuilder().setName("pin").setDescription("Pin a message by its message ID.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addStringOption(o => o.setName("message_id").setDescription("Message ID in this channel").setRequired(true)),
  async execute(i) {
    const id = i.options.getString("message_id").trim();
    if (!/^\d{17,20}$/.test(id)) return i.reply(done("Enter a valid message ID."));
    const message = await i.channel.messages.fetch(id).catch(() => null);
    if (!message) return i.reply(done("Message not found in this channel."));
    await message.pin(`Pinned by ${i.user.tag}`);
    return i.reply(done("Message pinned.", false));
  }
});

// 44. /unpin
commands.push({
  data: new SlashCommandBuilder().setName("unpin").setDescription("Unpin a message by its message ID.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addStringOption(o => o.setName("message_id").setDescription("Message ID in this channel").setRequired(true)),
  async execute(i) {
    const id = i.options.getString("message_id").trim();
    if (!/^\d{17,20}$/.test(id)) return i.reply(done("Enter a valid message ID."));
    const message = await i.channel.messages.fetch(id).catch(() => null);
    if (!message) return i.reply(done("Message not found in this channel."));
    await message.unpin(`Unpinned by ${i.user.tag}`);
    return i.reply(done("Message unpinned.", false));
  }
});

// 45. /threadcreate
commands.push({
  data: new SlashCommandBuilder().setName("threadcreate").setDescription("Create a public thread from the current message.")
    .addStringOption(o => o.setName("name").setDescription("Thread name").setRequired(true).setMaxLength(100)),
  async execute(i) {
    if (!i.channel?.send) return i.reply(done("Threads are not supported in this channel."));
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const starter = await i.channel.send({ content: `Thread started by ${i.user}.`, allowedMentions: { users: [i.user.id] } });
    const thread = await starter.startThread({ name: i.options.getString("name"), reason: `Created by ${i.user.tag}` });
    return i.editReply(`Created ${thread}.`);
  }
});

// 46. /membercount
commands.push({
  data: new SlashCommandBuilder().setName("membercount").setDescription("Show the server member count."),
  async execute(i) {
    const count = await i.guild.members.fetch({ withPresences: false }).then(m => m.size).catch(() => i.guild.memberCount);
    return i.reply(done(`This server has **${count}** members.`, false));
  }
});

// 47. /emojiinfo
commands.push({
  data: new SlashCommandBuilder().setName("emojiinfo").setDescription("Show information about a server emoji.")
    .addStringOption(o => o.setName("emoji_id").setDescription("Custom emoji ID").setRequired(true)),
  async execute(i) {
    const id = i.options.getString("emoji_id").trim();
    const emoji = await i.guild.emojis.fetch(id).catch(() => null);
    if (!emoji) return i.reply(done("Emoji not found. Enter a custom emoji ID."));
    const embed = new EmbedBuilder().setColor(0xA78BFA).setTitle(emoji.name || "Emoji")
      .setThumbnail(emoji.imageURL()).addFields(
        { name: "ID", value: emoji.id, inline: true },
        { name: "Animated", value: emoji.animated ? "Yes" : "No", inline: true },
        { name: "Available", value: emoji.available ? "Yes" : "No", inline: true }
      );
    return i.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  }
});

// 48. /invite
commands.push({
  data: new SlashCommandBuilder().setName("invite").setDescription("Create an invite for this channel.")
    .setDefaultMemberPermissions(PermissionFlagsBits.CreateInstantInvite)
    .addIntegerOption(o => o.setName("hours").setDescription("Expiry in hours; 0 means never").setMinValue(0).setMaxValue(168))
    .addIntegerOption(o => o.setName("uses").setDescription("Maximum uses; 0 means unlimited").setMinValue(0).setMaxValue(100)),
  async execute(i) {
    if (!i.channel?.createInvite) return i.reply(done("Invites are not supported in this channel."));
    const hours = i.options.getInteger("hours") ?? 24;
    const uses = i.options.getInteger("uses") ?? 0;
    const invite = await i.channel.createInvite({ maxAge: hours * 3600, maxUses: uses, unique: true, reason: `Created by ${i.user.tag}` });
    return i.reply(done(`Created invite: https://discord.gg/${invite.code}`, false));
  }
});

// 49. /verification
commands.push({
  data: new SlashCommandBuilder().setName("verification").setDescription("Change the server verification level.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption(o => o.setName("level").setDescription("New verification level").setRequired(true)
      .addChoices(
        { name: "None", value: "0" },
        { name: "Low", value: "1" },
        { name: "Medium", value: "2" },
        { name: "High", value: "3" },
        { name: "Very high", value: "4" }
      )),
  async execute(i) {
    const level = Number(i.options.getString("level"));
    await i.guild.setVerificationLevel(level, `Changed by ${i.user.tag}`);
    return i.reply(done(`Server verification level set to **${["None", "Low", "Medium", "High", "Very high"][level]}**.`, false));
  }
});

// 50. /notifications
commands.push({
  data: new SlashCommandBuilder().setName("notifications").setDescription("Set the server's default notification level.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption(o => o.setName("level").setDescription("Default notification setting").setRequired(true)
      .addChoices(
        { name: "All messages", value: "all" },
        { name: "Only mentions", value: "mentions" }
      )),
  async execute(i) {
    const value = i.options.getString("level") === "all"
      ? GuildDefaultMessageNotifications.AllMessages
      : GuildDefaultMessageNotifications.OnlyMentions;
    await i.guild.setDefaultMessageNotifications(value, `Changed by ${i.user.tag}`);
    return i.reply(done("Updated the server's default notification setting.", false));
  }
});


// 51. /rolescan
commands.push({
  data: new SlashCommandBuilder().setName("rolescan").setDescription("List every role and role ID in a specified server.")
    .setDefaultMemberPermissions(null)
    .addStringOption(o => o.setName("server_id").setDescription("ID of the server to scan").setRequired(true))
    .addIntegerOption(o => o.setName("page").setDescription("Page number").setMinValue(1)),
  async execute(i) {
    const OWNER_IDS = ["1472469553018830859", "1585164363298377839"];
    if (!OWNER_IDS.includes(i.user.id)) {
      return i.reply(done("This command is only available to the bot owner."));
    }

    const serverId = i.options.getString("server_id").trim();
    if (!/^[0-9]{17,20}$/.test(serverId)) {
      return i.reply(done("Enter a valid server ID."));
    }

    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const guild = await i.client.guilds.fetch(serverId).catch(() => null);
    if (!guild) return i.editReply("I could not find that server, or Opal is not in it.");

    const roles = await guild.roles.fetch().catch(() => null);
    if (!roles) return i.editReply("I could not retrieve roles. Check Opal's server access and try again.");

    const sorted = [...roles.values()].sort((a, b) => b.position - a.position || a.name.localeCompare(b.name));
    const perPage = 15;
    const pages = Math.max(1, Math.ceil(sorted.length / perPage));
    const page = i.options.getInteger("page") || 1;
    if (page > pages) return i.editReply(`There are only ${pages} page(s) for this server.`);

    const entries = sorted.slice((page - 1) * perPage, page * perPage);
    const description = entries.map((role, index) => {
      const number = (page - 1) * perPage + index + 1;
      return `**${number}. ${role.name}**\nID: \`${role.id}\``;
    }).join("\n\n") || "No roles were found.";

    const embed = new EmbedBuilder()
      .setColor(0xA78BFA)
      .setTitle(`Role scan — ${guild.name}`)
      .setDescription(description)
      .setFooter({ text: `Page ${page}/${pages} · ${sorted.length} role(s) · Server ID: ${guild.id}` });
    return i.editReply({ embeds: [embed] });
  }
});

// 52. /crossArole
commands.push({
  data: new SlashCommandBuilder().setName("crossarole").setDescription("Assign a role to a user in a specified server.")
    .setDefaultMemberPermissions(null)
    .addStringOption(o => o.setName("user_id").setDescription("Discord user ID").setRequired(true))
    .addStringOption(o => o.setName("server_id").setDescription("Target server ID").setRequired(true))
    .addStringOption(o => o.setName("role_id").setDescription("Role ID to assign").setRequired(true)),
  async execute(i) {
    const OWNER_IDS = ["1472469553018830859", "1585164363298377839"];
    if (!OWNER_IDS.includes(i.user.id)) {
      return i.reply(done("This command is only available to the bot owner."));
    }

    const userId = i.options.getString("user_id").trim();
    const serverId = i.options.getString("server_id").trim();
    const roleId = i.options.getString("role_id").trim();
    if (!/^\d{17,20}$/.test(userId)) return i.reply(done("Enter a valid Discord user ID."));
    if (!/^\d{17,20}$/.test(serverId)) return i.reply(done("Enter a valid server ID."));
    if (!/^\d{17,20}$/.test(roleId)) return i.reply(done("Enter a valid role ID."));

    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const guild = await i.client.guilds.fetch(serverId).catch(() => null);
    if (!guild) return i.editReply("I could not find that server, or Opal is not in it.");

    const me = await guild.members.fetchMe().catch(() => null);
    if (!me || !me.permissions.has(PermissionFlagsBits.ManageRoles)) {
      return i.editReply("Opal needs the Manage Roles permission in that server.");
    }

    const role = await guild.roles.fetch(roleId).catch(() => null);
    if (!role) return i.editReply("That role was not found in the specified server.");
    if (role.id === guild.id || role.managed || role.position >= me.roles.highest.position) {
      return i.editReply("That role is managed by an integration or is not below Opal's highest role.");
    }

    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member) return i.editReply("That user is not a member of the specified server.");
    if (!member.manageable) return i.editReply("Opal cannot manage that member because of Discord's role hierarchy.");
    if (member.roles.cache.has(role.id)) return i.editReply("That user already has this role.");

    try {
      await member.roles.add(role, `Cross-server role assignment by Opal's owner (${i.user.tag})`);
      return i.editReply(`Added **${role.name}** (${role.id}) to **${member.user.tag}** in **${guild.name}** (${guild.id}).`);
    } catch (error) {
      return i.editReply(`Role assignment failed: ${error.message || "Discord rejected the request."}`);
    }
  }
});

// 52. /whereami
commands.push({
  data: new SlashCommandBuilder()
    .setName("whereami")
    .setDescription("Show the servers Opal is currently in.")
    .setDefaultMemberPermissions(null)
    .addIntegerOption(o => o.setName("page").setDescription("Page number").setMinValue(1)),
  async execute(i) {
    const OWNER_IDS = ["1472469553018830859", "1585164363298377839"];
    if (!OWNER_IDS.includes(i.user.id)) {
      return i.reply(done("This command is only available to the bot owner."));
    }

    const guilds = [...i.client.guilds.cache.values()]
      .sort((a, b) => a.name.localeCompare(b.name));
    const perPage = 15;
    const pages = Math.max(1, Math.ceil(guilds.length / perPage));
    const page = i.options.getInteger("page") || 1;

    if (page > pages) {
      return i.reply(done(`There are only ${pages} page(s).`));
    }

    const entries = guilds.slice((page - 1) * perPage, page * perPage);
    const description = entries.map((guild, index) => {
      const number = (page - 1) * perPage + index + 1;
      return `**${number}. ${guild.name.replace(/([\\*_~`|])/g, "\\\\$1")}**\nID: \`${guild.id}\` · Members: ${guild.memberCount ?? "Unknown"}`;
    }).join("\n\n") || "Opal is not currently in any servers.";

    const embed = new EmbedBuilder()
      .setColor(0xA78BFA)
      .setTitle("Where Opal is")
      .setDescription(description)
      .setFooter({ text: `Page ${page}/${pages} · ${guilds.length} server(s) total` });

    return i.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  }
});

module.exports = commands;
