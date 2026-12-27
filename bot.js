import {Client,Events,GatewayIntentBits as Intents,ChannelType,PermissionFlagsBits as P,MessageFlags} from 'discord.js'
import {AudioPlayerStatus as A,VoiceConnectionStatus as V,joinVoiceChannel,entersState,createAudioPlayer,createAudioResource,StreamType,NoSubscriberBehavior} from '@discordjs/voice'
import {spawn,execFileSync} from 'node:child_process'
import {existsSync,mkdirSync,readFileSync,realpathSync} from 'node:fs'
import {join,sep} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import {commands,Queue,lookup,panel,browse,browsable,channelPolicy,queueView,replacePanel} from './player.js'

for(const file of ['.env','.env.channels'])if(existsSync(file))process.loadEnvFile(file)
const env=process.env
if(!env.DISCORD_TOKEN)throw Error('Set DISCORD_TOKEN in your host secret store.')
const library=env.MUSIC_DIR||'library'
const root=existsSync(library)?realpathSync(library):library
const catalog=join(root,'catalog.json')
const {tracks,playlists=[]}=existsSync(catalog)?JSON.parse(readFileSync(catalog,'utf8')):{tracks:[]}
if(!tracks.length)console.warn('Library empty. Add authorized files and library/catalog.json to enable playback.')
const index=new Map()
for(const t of tracks){
 if(!t.id||!t.title||index.has(t.id))throw Error('Each track needs a unique id and title')
 t.path=realpathSync(join(root,t.file))
 if(!t.path.startsWith(root+sep)||!/[.](mp3|flac|wav|m4a|ogg|opus)$/i.test(t.path))throw Error('Invalid media path')
 t.duration=Number(execFileSync('ffprobe',['-v','error','-protocol_whitelist','file,pipe','-show_entries','format=duration','-of','csv=p=0',t.path],{timeout:10000}))
 if(!(t.duration>0&&t.duration<=86400))throw Error('Invalid track duration: '+t.id)
 index.set(t.id,t)
}
for(const p of playlists)if(!p.tracks.length||p.tracks.some(id=>!index.has(id)))throw Error('Invalid playlist: '+p.title)
const dir=env.DATA_DIR||'data'
mkdirSync(dir,{recursive:true})
const db=new DatabaseSync(join(dir,'favorites.db'))
db.exec('CREATE TABLE IF NOT EXISTS fav(g TEXT,u TEXT,t TEXT,PRIMARY KEY(g,u,t))')
const client=new Client({intents:[Intents.Guilds,Intents.GuildVoiceStates],allowedMentions:{parse:[]}})
const sessions=new Map()
const paused=s=>[A.Paused,A.AutoPaused].includes(s.player.state.status)
const position=s=>Math.min(s.current.duration,s.start+s.resource.playbackDuration*s.rate/1000)
function render(s){
 if(!s.message||!s.current||s.editing||s.closed||s.replacing)return
 const msg=s.message
 s.editing=true
 msg.edit(panel(s,position(s),paused(s),'DHWANI')).catch(e=>{
  if(e.code===10008&&s.message===msg)s.message=null
 }).finally(()=>s.editing=false)
}
function close(s,reason='Playback stopped.'){
 if(s.closed)return
 s.closed=true
 sessions.delete(s.guild.id)
 clearInterval(s.timer)
 s.child?.kill()
 s.player.stop(true)
 if(s.conn.state.status!==V.Destroyed)s.conn.destroy()
 s.message?.edit({content:reason,components:[],embeds:[]}).catch(()=>{})
}
function play(s,at=0,hold=false){
 s.child?.kill()
 s.start=Math.max(0,Math.min(at,Math.max(0,s.current.duration-0.1)))
 const child=s.child=spawn('ffmpeg',['-nostdin','-v','error','-threads','1','-filter_threads','1','-protocol_whitelist','file,pipe','-ss',String(s.start),
  '-i',s.current.path,'-vn','-af','atempo='+s.rate,'-ar','48000','-ac','2','-f','s16le','pipe:1'],
  {stdio:['ignore','pipe','ignore']})
 const r=s.resource=createAudioResource(child.stdout,{inputType:StreamType.Raw,inlineVolume:true})
 r.volume.setVolume(s.volume/100)
 s.hold=hold
 child.once('error',()=>failed(s,r))
 child.once('exit',code=>{if(code)failed(s,r)})
 s.player.play(r)
}
function failed(s,r){
 if(!s.closed&&s.resource===r){
  s.autoplay=false;s.loop=false
  advance(s,'error')
 }
}
function advance(s,action){
 if(s.move(action,tracks)){
  if(s.channel)s.replacing=true
  play(s)
  if(s.channel)show(s,s.channel).catch(()=>{console.warn('Could not post new player');render(s)})
 }
 else close(s,action==='error'?'Audio failed. Check the library file and FFmpeg.':'Queue finished. Use /play to start again.')
}
async function connect(guild,vc,items){
 const s=Object.assign(new Queue(),{guild,vc,id:randomUUID(),joining:true})
 s.add(items)
 s.player=createAudioPlayer({behaviors:{noSubscriber:NoSubscriberBehavior.Pause}})
 s.conn=joinVoiceChannel({guildId:guild.id,channelId:vc.id,adapterCreator:guild.voiceAdapterCreator,selfDeaf:true})
 sessions.set(guild.id,s)
 s.conn.on('error',()=>close(s,'Voice connection failed. Try /play again.'))
 s.conn.on(V.Disconnected,()=>close(s,'Disconnected from voice.'))
 s.player.on('error',e=>failed(s,e.resource))
 s.player.on(A.Playing,()=>{if(s.hold){s.hold=false;s.player.pause()}render(s)})
 s.player.on(A.Idle,old=>{
  if(!s.closed&&old.resource===s.resource)advance(s,'end')
 })
 try{
  s.ready=entersState(s.conn,V.Ready,15000)
  await s.ready
  if(s.closed)throw Error()
  s.conn.subscribe(s.player)
  s.joining=false
  advance(s,'start')
  s.timer=setInterval(()=>{
   if(!vc.members.some(m=>!m.user.bot))s.empty=(s.empty||0)+5
   else s.empty=0
   if(s.empty>=60||guild.members.me?.voice.channelId!==vc.id)return close(s,'Left the voice channel.')
   if(paused(s))s.idle=(s.idle||0)+5
   else {s.idle=0;render(s)}
   if(s.idle>=600)close(s,'Disconnected after 10 minutes paused.')
  },5000)
  return s
 }catch{close(s);throw Error('Could not join. Check Connect, Speak, channel capacity and UDP access.')}
}
async function show(s,channel){
 try{
  await replacePanel(s,channel,()=>panel(s,position(s),paused(s),'DHWANI'))
 }catch{throw Error('Audio started but the panel failed. Check Send Messages and Embed Links, then use /nowplaying.')}
}
async function handle(i){
 const guild=i.guild, user=i.user.id
 let s=sessions.get(guild.id)
 const button=i.isButton()
 const modal=i.isModalSubmit()
 const paging=button&&i.customId.startsWith('page:')
 let cmd=modal||button?i.customId.split(':')[2]:i.commandName
 if((button||modal)&&(i.customId.split(':')[1]!==s?.id||button&&!paging&&i.message.id!==s?.message?.id))return 'That panel is no longer active.'
 if(cmd==='favorites'){
  const saved=db.prepare('SELECT t FROM fav WHERE g=? AND u=? ORDER BY rowid DESC LIMIT 25').all(guild.id,user)
  return saved.map(x=>index.get(x.t)?.title).filter(Boolean).join('\n')||'Use ❤️ Fav on the player to save a track.'
 }
 const vc=guild.voiceStates.cache.get(user)?.channel
 const policy=channelPolicy(guild,env)
 if(policy?.voice.length&&!policy.voice.includes(vc?.id))return 'Join a music room first: '+policy.voice.map(id=>'<#'+id+'>').join(' · ')
 if(!vc||vc.type!==ChannelType.GuildVoice)return 'Join a regular voice channel first.'
 if(s&&s.vc.id!==vc.id)return 'Already playing in <#'+s.vc.id+'>. Join that channel to control playback.'
 if(paging)return queueView(s,Number(cmd))
 if(s?.joining){
  try{await s.ready}catch{return 'Voice connection failed. Try again.'}
  if(s.closed)return 'Playback ended. Try again.'
 }
 if(['play','playlist','pnext','nowplaying'].includes(cmd)){
  if(![ChannelType.GuildText,ChannelType.GuildAnnouncement].includes(i.channel?.type)||
   !i.channel.permissionsFor(guild.members.me)?.has([P.ViewChannel,P.SendMessages,P.EmbedLinks]))
   return 'Use a text channel where I can send messages and embed links.'
 }
 if(['play','playlist','pnext'].includes(cmd)){
  const list=cmd==='playlist'
  const query=modal?i.fields.getTextInputValue('query'):i.options.getString(list?'list':'song',true)
  const item=lookup(list?playlists:tracks,query)
  if(!item)return 'No library match. Try a title or a link mapped by the library owner.'
  const items=(list?item.tracks.map(id=>index.get(id)):[item]).map(t=>({...t,by:i.user.username}))
  if(items.length>200)return 'Choose a playlist with up to 200 tracks.'
  if(!s){
   if(!vc.joinable||!vc.permissionsFor(guild.members.me)?.has(P.Speak))return 'I need Connect and Speak permissions and a free voice slot.'
   s=await connect(guild,vc,items)
  }else s.add(items,cmd==='pnext')
  if(!s.message&&!s.replacing)await show(s,i.channel)
  else render(s)
  return 'Added '+items.length+' track(s) • '+item.title
 }
 if(!s?.current)return 'Nothing playing. Start with /play.'
 if(cmd==='queue')return queueView(s)
 if(cmd==='nowplaying'){await show(s,i.channel);return 'Player opened here.'}
 if(cmd==='favorite'){
  const args=[guild.id,user,s.current.id]
  if(db.prepare('DELETE FROM fav WHERE g=? AND u=? AND t=?').run(...args).changes)return 'Removed from favorites.'
  db.prepare('INSERT INTO fav VALUES(?,?,?)').run(...args)
  return 'Saved to /favorites.'
 }
 if(cmd==='toggle')cmd=paused(s)?'resume':'pause'
 const pos=position(s)
 switch(cmd){
  case 'stop':close(s);return 'Stopped and disconnected.'
  case 'pause':if(!s.player.pause())return 'Unable to pause right now.';break
  case 'resume':if(!s.player.unpause())return 'Playback is not paused.';break
  case 'skip':case 'previous':advance(s,cmd);break
  case 'shuffle':s.shuffle();break
  case 'loop':case 'autoplay':s[cmd]=!s[cmd];break
  case 'up':case 'down':case 'volume':
   s.volume=button?Math.max(0,Math.min(100,s.volume+(cmd==='up'?10:-10))):i.options.getInteger('percent',true)
   s.resource.volume.setVolume(s.volume/100);break
  case 'speed':case 'faster':
   s.rate=button?(s.rate>=2?0.5:Math.min(2,s.rate+0.25)):i.options.getNumber('rate',true)
   play(s,pos,paused(s)||s.hold);break
  case 'seek':case 'forward':case 'back':{
   const sec=button?pos+(cmd==='back'?-10:10):i.options.getInteger('seconds',true)
   if(sec>=s.current.duration)advance(s,'skip')
   else play(s,sec,paused(s)||s.hold)
   break
  }
  default:return 'Unknown control.'
 }
 render(s)
 return '✓ '+cmd
}
client.on(Events.InteractionCreate,async i=>{
 if(!(i.isChatInputCommand()||i.isButton()&&/^(music|page):/.test(i.customId)||i.isModalSubmit()&&i.customId.startsWith('request:')))return
 try{
  const installed=i.inCachedGuild()&&i.authorizingIntegrationOwners?.['0']===i.guildId
  const policy=installed&&channelPolicy(i.guild,env)
  if(policy&&policy.text!==i.channelId)return await i.reply({content:'Use <#'+policy.text+'> for DHWANI commands.',flags:MessageFlags.Ephemeral})
  if(installed&&i.isButton()&&/:(add|addlist)$/.test(i.customId)){
   const s=sessions.get(i.guildId),list=i.customId.endsWith(':addlist')
   if(!s||s.message?.id!==i.message.id)return await i.reply({content:'Open the latest player.',flags:MessageFlags.Ephemeral})
   return await i.showModal({title:list?'Add playlist':'Add song',custom_id:'request:'+s.id+':'+(list?'playlist':'play'),
    components:[{type:1,components:[{type:4,style:1,custom_id:'query',label:'Library title or mapped link',required:true,max_length:300}]}]})
  }
  const paging=i.isButton()&&i.customId.startsWith('page:')
  if(paging)await i.deferUpdate()
  else await i.deferReply({flags:MessageFlags.Ephemeral})
  if(i.isChatInputCommand()&&browsable(i.commandName)){
   const list=i.commandName==='playlist'
   const query=i.options.getString(list?'list':'song')
   if(!query||!installed)return await i.editReply(browse(i.commandName,list?playlists:tracks,query))
  }
  if(!installed)return await i.editReply('Voice controls need a server installation of DHWANI.')
  let result
  try{result=await handle(i)}catch(e){
   result=/^(Queue limit|No previous|Could not join|Audio started|Opening the player)/.test(e.message)?e.message:'Playback failed. Check voice access and try again.'
   console.error('Player error',e.name,e.code)
  }
  await i.editReply(typeof result==='string'?{content:result.slice(0,1900),allowedMentions:{parse:[]},embeds:[],components:[]}:result)
 }catch(e){console.error('Interaction error',e.code)}
})
client.once(Events.ClientReady,async()=>{
 try{
  if(client.user.id!==(env.APP_ID||'1586812808077648077'))throw Error('Unexpected application')
  await client.application.commands.set(commands)
  console.log('DHWANI ready. Registered',commands.length,'commands.')
 }catch(e){console.error('Check APP_ID and command setup',e.code);process.exit(1)}
})
client.on(Events.GuildDelete,g=>{if(sessions.has(g.id))close(sessions.get(g.id))})
for(const sig of ['SIGTERM','SIGINT'])process.once(sig,()=>{
 for(const s of sessions.values())close(s,'Player restarting.')
 client.destroy();db.close()
})
client.login(env.DISCORD_TOKEN).catch(()=>{console.error('Discord login failed. Check the token.');process.exit(1)})
