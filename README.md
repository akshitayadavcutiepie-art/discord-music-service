# DHWANI

## Player guide

1. Join a voice room. In **DHWANI / Music lounge**, select **Upload audio** for a file or **Play link** for a Discord attachment or approved direct audio link. You can also choose a playlist when the host has configured one.
2. Select **Queue** to check your place. **Shuffle** changes the order for everyone in your room. **Open player** brings back the live controls.
3. Use **Prev**, **Pause**, **Skip** and the volume buttons. **Loop** repeats the current track. **Stop** clears the whole room queue.

The lounge appears in the configured commands channel. In other servers, use /nowplaying from voice to open it. Music app share pages cannot be played directly.

## Direct audio and room players

Use /play file with an audio attachment, or /play song with a Discord CDN audio attachment URL. Share only recordings authorized for voice playback. The file limit is 15 MB and one hour. Uploaded audio is temporary and cannot be favorited. For your own HTTPS audio storage set AUDIO_BASES to comma-separated trusted directory URLs ending in /. Redirects and streaming-service pages are unsupported.

Set PLAYER_TOKEN_1 and PLAYER_TOKEN_2 in the host secret manager, one unique bot identity for each of the first two MUSIC_VOICE entries in order. Set PLAYER_ID_1 and PLAYER_ID_2 for identity checks. Invite each player with View Channel, Connect and Speak in its assigned room, then restart. Use one set of commands from DHWANI. Player bots use the same playback engine with separate queues and stay connected between songs. A moderator disconnect is respected. The controller can play in one unassigned room per guild. Capacity depends on available memory, CPU and host plan. Keep all tokens and channel IDs private.

![DHWANI](dhwani.png)

[Add DHWANI to Discord](https://discord.com/oauth2/authorize?client_id=1586812808077648077)

User Install provides private catalog browsing with /play and /playlist. Both commands accept an optional title or mapped link. Only Guild Install enables voice playback. The operator's catalog titles, artists and playlist names are visible to all app users. Never add private recordings to the shared catalog.

A Discord music bot with 18 slash commands, independent server queues and a live voice player.

Separate from Zemo. The player is branded DHWANI. Set the bot username to DHWANI in the Discord Developer Portal. Edit rows in player.js to change the controls. One always-on instance manages one queue per active room, with one FFmpeg process per active guild. Each listener in the same voice channel may control playback. The panel is public in the chosen text channel. Command acknowledgements and favorites are private.

## Setup

1. In Discord Developer Portal select application 1586812808077648077. Reset any exposed bot token. Turn on Public Bot, disable Requires OAuth2 Code Grant for the simple invitation flow and leave Interactions Endpoint URL empty. Use Guild Install with bot and applications.commands. Give View Channels, Send Messages, Embed Links, Connect and Speak. No privileged intents or Administrator required. Use a regular voice channel. Check channel overrides.
2. Use a persistent Linux Docker host with UDP and WebSocket access. Store DISCORD_TOKEN via the host's secret manager or in an untracked .env beside compose.yaml with owner-only permissions. Never put it in a build argument. The public key is unnecessary for Gateway events.
3. Create library/catalog.json from catalog.example.json. Replace example records with local media you have permission to broadcast commercially to every installed server. Only the trusted operator can populate this shared catalog. Set an optional cover to a public HTTPS artwork URL. Track and playlist links are lookup aliases, including Spotify and YouTube URLs. No remote playlist imports or third-party stream extraction. Duration is measured by ffprobe at startup. Restart after catalog changes.
4. Run docker compose up -d --build and docker compose logs -f voice. Startup replaces the dedicated application's global commands. Run only one instance per token. Test with a private guild before publishing the invite.
5. Join voice, then use /play song:My Intro and /playlist list:Studio Mix with your own catalog titles. Confirm pause, seek, speed, stop and independent playback in a second guild. Check that a user in another voice channel cannot control playback. Use /nowplaying to reopen a deleted panel. Bar updates every five seconds while playing. Unassigned empty channels time out after 60 seconds, paused sessions after 10 minutes.

## Commands

- /play, /pnext, /playlist, /queue, /nowplaying
- /pause, /resume, /previous, /skip, /stop
- /seek (seconds), /speed (0.5–2), /volume (0–100)
- /shuffle, /loop (current track), /autoplay (random library radio)
- /favorite (toggle), /favorites (last 25 saved titles)

## Operations

Use Docker Compose 2.24+ for optional private channel settings. Keep an untracked .env.channels beside compose.yaml with MUSIC_TEXT set to the command channel ID and MUSIC_VOICE set to comma-separated voice channel IDs. Only the guild containing those channels is restricted. Other guilds keep their own queues. Without extra player tokens, one room can play per guild at a time. Without this file, the bot accepts any eligible channel.

Each new track gets a new message. DHWANI removes its prior panel only after the replacement is posted. Add song and Add playlist append library requests, including duplicates. Queue shows eight upcoming tracks per page with private navigation. Use /pnext for priority requests.

Run npm test for offline tests. Container build checks dependencies. Favorites store guild, user and track IDs in SQLite on the favorites volume. Queues are in memory. Use /favorite again on a track to remove it. Plan data deletion requests, support, privacy disclosures, host backups, dependency locking, load tests and capacity limits before commercial launch. The service has no billing or licensing integration. Do not publish a private catalog to all guilds.
