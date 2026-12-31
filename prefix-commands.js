const fs = require("node:fs");
const path = require("node:path");
const { ApplicationCommandOptionType } = require("discord.js");

const settingsPath = path.join(__dirname, "database", "server-settings.json");

function getPrefix(guildId) {
  try {
    const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    return settings[guildId]?.prefix || "/";
  } catch {
    return "/";
  }
}

function tokenize(input) {
  return input.match(/"[^"]*"|'[^']*'|\S+/g)?.map(value =>
    value.replace(/^(["'])(.*)\1$/, "$2")
  ) || [];
}

function optionType(option) {
  return option.type;
}

async function resolveOption(message, option, token) {
  if (token == null) return null;
  const type = optionType(option);
  if (type === ApplicationCommandOptionType.User) {
    const id = token.match(/^<@!?(\d+)>$/)?.[1] || token.match(/^\d{17,20}$/)?.[0];
    if (id) return message.client.users.fetch(id).catch(() => null);
    const member = message.guild.members.cache.find(m =>
      m.user.username.toLowerCase() === token.toLowerCase() ||
      m.displayName.toLowerCase() === token.toLowerCase()
    );
    return member?.user || null;
  }
  if (type === ApplicationCommandOptionType.Role) {
    const id = token.match(/^<@&(\d+)>$/)?.[1] || token.match(/^\d{17,20}$/)?.[0];
    if (id) return message.guild.roles.fetch(id).catch(() => null);
    return message.guild.roles.cache.find(r => r.name.toLowerCase() === token.toLowerCase()) || null;
  }
  if (type === ApplicationCommandOptionType.Channel) {
    const id = token.match(/^<#(\d+)>$/)?.[1] || token.match(/^\d{17,20}$/)?.[0];
    if (id) return message.guild.channels.fetch(id).catch(() => null);
    return message.guild.channels.cache.find(c => c.name.toLowerCase() === token.toLowerCase()) || null;
  }
  if (type === ApplicationCommandOptionType.Integer || type === ApplicationCommandOptionType.Number) {
    const number = Number(token);
    return Number.isFinite(number) ? number : null;
  }
  if (type === ApplicationCommandOptionType.Boolean) {
    if (/^(true|yes|on)$/i.test(token)) return true;
    if (/^(false|no|off)$/i.test(token)) return false;
    return null;
  }
  return token;
}

function makeOptions(values) {
  return {
    getString: name => values[name] ?? null,
    getInteger: name => values[name] ?? null,
    getNumber: name => values[name] ?? null,
    getBoolean: name => values[name] ?? null,
    getUser: name => values[name] ?? null,
    getMember: name => values[name] ?? null,
    getRole: name => values[name] ?? null,
    getChannel: name => values[name] ?? null,
    getAttachment: name => values[name] ?? null,
    getMentionable: name => values[name] ?? null
  };
}

function cleanPayload(payload) {
  if (typeof payload === "string") return payload;
  const copy = { ...payload };
  delete copy.ephemeral;
  delete copy.fetchReply;
  return copy;
}

async function runPrefixCommand(message, client) {
  if (!message.guild || message.author.bot) return;
  const configuredPrefix = getPrefix(message.guild.id);
  const crossARoleAlias = /^\\.crossarole(?:\\s|$)/i.test(message.content);
  const prefix = crossARoleAlias ? "." : configuredPrefix;
  if (!prefix || prefix === "/" && !crossARoleAlias || !message.content.startsWith(prefix)) return;

  const parts = tokenize(message.content.slice(prefix.length).trim());
  const commandName = (parts.shift() || "").toLowerCase();
  if (!commandName) return;

  const command = client.commands.get(commandName);
  if (!command) return;
  try {
    const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    if (settings[message.guild.id]?.disabledCommands?.includes(commandName) && !message.member.permissions.has("Administrator")) {
      return message.reply("That command is disabled in this server.");
    }
  } catch {}

  const requiredPermissions = command.data.toJSON().default_member_permissions;
  if (requiredPermissions && !message.member.permissions.has(BigInt(requiredPermissions))) {
    return message.reply("You do not have permission to use this command.");
  }

  const definitions = command.data.toJSON().options || [];
  const values = {};
  let cursor = 0;

  for (let index = 0; index < definitions.length; index++) {
    const option = definitions[index];
    if (option.type === ApplicationCommandOptionType.Subcommand ||
        option.type === ApplicationCommandOptionType.SubcommandGroup) {
      return message.reply("This command's options are not supported in prefix mode yet. Use its slash command.");
    }

    let raw;
    if (option.type === ApplicationCommandOptionType.String && index === definitions.length - 1) {
      raw = parts.slice(cursor).join(" ");
      cursor = parts.length;
    } else {
      raw = parts[cursor++];
    }

    if (raw == null || raw === "") {
      if (option.required) {
        const usage = definitions.map(item => item.required ? `<${item.name}>` : `[${item.name}]`).join(" ");
        return message.reply(`Missing required option: **${option.name}**. Usage: \`${prefix}${commandName} ${usage}\``);
      }
      continue;
    }

    const resolved = await resolveOption(message, option, raw);
    if (resolved == null) {
      return message.reply(`I couldn't find a valid **${option.name}** value. Use a mention or ID for users, roles, and channels.`);
    }
    if (option.choices && !option.choices.some(choice => String(choice.value) === String(resolved))) {
      return message.reply(`Invalid value for **${option.name}**. Valid choices: ${option.choices.map(choice => choice.name).join(", ")}.`);
    }
    if (option.min_value != null && resolved < option.min_value ||
        option.max_value != null && resolved > option.max_value) {
      return message.reply(`**${option.name}** is outside the allowed range.`);
    }
    if (typeof resolved === "string" && option.max_length && resolved.length > option.max_length) {
      return message.reply(`**${option.name}** is too long.`);
    }
    values[option.name] = resolved;
  }

  if (cursor < parts.length) {
    return message.reply("Too many arguments. Check the command's options and try again.");
  }

  let deferredMessage = null;
  const interactionLike = {
    client,
    guild: message.guild,
    guildId: message.guild.id,
    channel: message.channel,
    channelId: message.channel.id,
    user: message.author,
    member: message.member,
    memberPermissions: message.member.permissions,
    options: makeOptions(values),
    replied: false,
    deferred: false,
    reply: async payload => {
      interactionLike.replied = true;
      if (deferredMessage) return deferredMessage.edit(cleanPayload(payload));
      return message.channel.send(cleanPayload(payload));
    },
    deferReply: async () => {
      interactionLike.deferred = true;
      deferredMessage = await message.channel.send("⏳ Working…");
      return deferredMessage;
    },
    editReply: async payload => {
      if (!deferredMessage) deferredMessage = await message.channel.send(cleanPayload(payload));
      else await deferredMessage.edit(cleanPayload(payload));
      interactionLike.replied = true;
      return deferredMessage;
    },
    followUp: async payload => message.channel.send(cleanPayload(payload))
  };

  try {
    await command.execute(interactionLike, client);
  } catch (error) {
    console.error(`[Prefix command: ${commandName}]`, error);
    const response = "Opal encountered an error while running that command. Check the bot's permissions and the command arguments.";
    if (deferredMessage) await deferredMessage.edit(response).catch(() => {});
    else await message.reply(response).catch(() => {});
  }
}

module.exports = { runPrefixCommand, getPrefix };
