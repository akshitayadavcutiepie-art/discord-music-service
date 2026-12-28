import {Client,Events,GatewayIntentBits as Intents,ChannelType,PermissionFlagsBits as P,MessageFlags} from 'discord.js'
import {AudioPlayerStatus as A,VoiceConnectionStatus as V,joinVoiceChannel,entersState,createAudioPlayer,createAudioResource,StreamType,NoSubscriberBehavior} from '@discordjs/voice'
import {spawn,execFileSync,execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createWriteStream,unlinkSync} from 'node:fs'
import {pipeline} from 'node:stream/promises'
import {tmpdir} from 'node:os'
import {mediaURL,resolveMedia,playerSlot,home,uploadDialog,streamPage} from './player.js'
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
if(!tracks.length)console.warn('Direct audio enabled. No optional catalog loaded.')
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
async function publishHome(){
 if(!env.MUSIC_TEXT)return
 const channel=client.channels.cache.get(env.MUSIC_TEXT)
 if(!channel?.isTextBased())return console.warn('Music lounge channel unavailable')
 db.exec('CREATE TABLE IF NOT EXISTS lounge(channel TEXT PRIMARY KEY,message TEXT)')
 const saved=db.prepare('SELECT message FROM lounge WHERE channel=?').get(channel.id)
 const payload=home(channelPolicy(channel.guild,env)?.voice)
 if(saved){
  try{await channel.messages.edit(saved.message,payload);return}
  catch(e){if(e.code!==10008)throw e}
 }
 const msg=await channel.send(payload)
 db.prepare('INSERT OR REPLACE INTO lounge VALUES(?,?)').run(channel.id,msg.id)
 console.log('Music lounge ready')
}
const players=new Map(),standby=new Map(),temporary=new Map()
const presenceCache=new WeakMap()
function updateActivity(){
 const active=[...sessions.values()].filter(s=>!s.closed&&s.current&&!paused(s))
 for(const [slot,bot] of [[0,client],...players]){
  if(!bot.isReady())continue
  const count=slot?active.filter(s=>s.voiceBot===bot).length:active.length
  const name=count?('DHWANI • '+count+' active room'+(count===1?'':'s')):slot?'Room '+slot+' • Ready':'DHWANI • /play'
  if(presenceCache.get(bot)===name)continue
  bot.user.setActivity(name,{type:2})
  presenceCache.set(bot,name)
 }
}
let loading=false
function release(t){
 if(!t?.temporary||!temporary.has(t.path))return
 try{unlinkSync(t.path);temporary.delete(t.path)}catch{}
}
function collect(s){
 const keep=new Set([s.current,...s.pending,...s.history])
 for(const t of s.files||[])if(s.closed||!keep.has(t)){release(t);s.files.delete(t)}
}
async function receive(url){
 if(loading||[...temporary.values()].reduce((a,b)=>a+b,0)>45000000)throw Error('Audio cache busy. Try again shortly.')
 loading=true
 const id=randomUUID(),path=join(tmpdir(),'dhwani-'+id)
 try{
  const {response:res,source}=await resolveMedia(url,env.AUDIO_BASES)
  url=source
  if(!res.ok||Number(res.headers.get('content-length'))>15000000)throw Error()
  let size=0
  await pipeline(res.body,async function*(source){
   for await(const chunk of source){
    size+=chunk.length
    if(size>15000000)throw Error()
    yield chunk
   }
  },createWriteStream(path,{flags:'wx',mode:0o600}))
  const formats='mp3,wav,flac,ogg,mov'
  const {stdout}=await promisify(execFile)('ffprobe',['-v','error','-protocol_whitelist','file','-format_whitelist',formats,'-select_streams','a:0','-show_entries','stream=codec_type:format=duration','-of','json',path],{timeout:5000,maxBuffer:16384})
  const info=JSON.parse(stdout),duration=Number(info.format?.duration)
  if(!info.streams?.length||!(duration>0&&duration<=3600))throw Error()
  const title=decodeURIComponent(url.pathname.split('/').pop()).replace(/[\r\n*_@<>]/g,' ').slice(0,100)
  temporary.set(path,size)
  return {id,title,path,duration,formats,temporary:true,artist:'Shared audio'}
 }catch{
  try{unlinkSync(path)}catch{}
  throw Error('Audio unavailable. Use a valid MP3, WAV, FLAC, M4A or Ogg file up to 15 MB and one hour.')
 }finally{loading=false}
}
function roomKey(guild,user){return guild.voiceStates.cache.get(user)?.channelId}
function park(worker,slot){
 const id=env.MUSIC_VOICE?.split(',')[slot-1]?.trim(),vc=worker.channels.cache.get(id)
 if(!id||standby.has(id))return
 if(!vc||vc.type!==ChannelType.GuildVoice||!vc.joinable||!vc.permissionsFor(vc.guild.members.me)?.has(P.Speak)){
  console.warn('Player needs server access or voice permissions',slot);return
 }
 if(vc.guild.members.me?.voice.channelId&&vc.guild.members.me.voice.channelId!==id)return
 const conn=joinVoiceChannel({group:worker.user.id,guildId:vc.guild.id,channelId:id,adapterCreator:vc.guild.voiceAdapterCreator,selfDeaf:true})
 standby.set(id,conn)
 const leave=()=>{
  if(standby.get(id)!==conn)return
  standby.delete(id)
  if(sessions.get(id)?.conn===conn)close(sessions.get(id),'Voice disconnected.')
  if(conn.state.status!==V.Destroyed)conn.destroy()
 }
 conn.on('error',()=>console.warn('Player transport error',slot))
 conn.on(V.Disconnected,async(_,state)=>{
  if(state.closeCode===4014)return leave()
  try{
   await entersState(conn,V.Ready,10000)
  }catch{
   if(standby.get(id)!==conn)return
   if(vc.guild.members.me?.voice.channelId!==id||!vc.permissionsFor(vc.guild.members.me)?.has([P.Connect,P.Speak]))return leave()
   try{conn.rejoin();await entersState(conn,V.Ready,15000)}catch{leave()}
  }
 })
 conn.on(V.Ready,()=>console.log('Player ready',slot))
 worker.on(Events.VoiceStateUpdate,(old,next)=>{if(old.id===worker.user.id&&old.channelId===id&&next.channelId!==id)leave()})
}
function startPlayers(){
 const seen=new Set([env.DISCORD_TOKEN])
 for(let slot=1;slot<=2;slot++){
  const token=env['PLAYER_TOKEN_'+slot]
  if(!token||seen.has(token))continue
  seen.add(token)
  const worker=new Client({intents:[Intents.Guilds,Intents.GuildVoiceStates]})
  players.set(slot,worker)
  worker.once(Events.ClientReady,()=>{
   if(env['PLAYER_ID_'+slot]&&worker.user.id!==env['PLAYER_ID_'+slot]){
    console.warn('Wrong player identity',slot);worker.destroy();return
   }
   park(worker,slot)
   worker.on(Events.GuildCreate,g=>{if(g.channels.cache.has(env.MUSIC_VOICE?.split(',')[slot-1]?.trim()))park(worker,slot)})
  })
  worker.login(token).catch(()=>console.warn('Could not start player',slot))
 }
}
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
 sessions.delete(s.vc.id)
 clearInterval(s.timer)
 s.child?.kill()
 s.player.stop(true)
 s.subscription?.unsubscribe()
 if(!s.dedicated&&s.conn.state.status!==V.Destroyed)s.conn.destroy()
 collect(s)
 s.message?.edit({content:reason,components:[],embeds:[]}).catch(()=>{})
}
function play(s,at=0,hold=false){
 s.child?.kill()
 s.start=Math.max(0,Math.min(at,Math.max(0,s.current.duration-0.1)))
 const child=s.child=spawn('ffmpeg',['-nostdin','-v','error','-threads','1','-filter_threads','1','-protocol_whitelist','file,pipe','-ss',String(s.start),
  ...(s.current.formats?['-format_whitelist',s.current.formats]:[]),'-i',s.current.path,'-vn','-af','atempo='+s.rate,'-ar','48000','-ac','2','-f','s16le','pipe:1'],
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
  collect(s)
  if(s.channel)show(s,s.channel).catch(()=>{console.warn('Could not post new player');render(s)})
 }
 else close(s,action==='error'?'Audio failed. Check the library file and FFmpeg.':'Queue finished. Use /play to start again.')
}
// Only the controller handles interactions. Reserve one voice identity per room per guild.
function chooseVoice(guild,vc,policy){
 const slot=playerSlot(policy,vc.id)
 if(standby.has(vc.id))return players.get(slot)
 if(policy&&slot<=2&&players.has(slot))return null
 const installed=policy?[]:[...players.values()].filter(bot=>bot.guilds.cache.has(guild.id))
 for(const bot of installed.length?installed:[client]){
  if(!bot.isReady())continue
  if([...sessions.values()].some(s=>s.guild.id===guild.id&&s.voiceBot===bot))continue
  const room=bot.channels.cache.get(vc.id)
  if(!room?.joinable||!room.permissionsFor(room.guild.members.me)?.has(P.Speak))continue
  const current=room.guild.members.me.voice.channelId
  if(!current||current===vc.id)return bot
 }
 return null
}
async function connect(guild,vc,items,voiceBot){
 const voiceRoom=voiceBot.channels.cache.get(vc.id)
 const parked=standby.get(vc.id)
 const s=Object.assign(new Queue(),{guild,vc,voiceBot,id:randomUUID(),joining:true,dedicated:!!parked,files:new Set(items.filter(t=>t.temporary))})
 s.add(items)
 s.player=createAudioPlayer({behaviors:{noSubscriber:NoSubscriberBehavior.Pause}})
 s.conn=parked||joinVoiceChannel({group:voiceBot.user.id,guildId:guild.id,channelId:vc.id,adapterCreator:voiceRoom.guild.voiceAdapterCreator,selfDeaf:true})
 sessions.set(vc.id,s)
 if(!parked){
  s.conn.on('error',()=>close(s,'Voice connection failed. Try /play again.'))
  s.conn.on(V.Disconnected,()=>close(s,'Disconnected from voice.'))
 }
 s.player.on('error',e=>failed(s,e.resource))
 s.player.on(A.Playing,()=>{if(s.hold){s.hold=false;s.player.pause()}render(s)})
 s.player.on(A.Idle,old=>{
  if(!s.closed&&old.resource===s.resource)advance(s,'end')
 })
 try{
  s.ready=entersState(s.conn,V.Ready,15000)
  await s.ready
  if(s.closed)throw Error()
  s.subscription=s.conn.subscribe(s.player)
  s.joining=false
  advance(s,'start')
  s.timer=setInterval(()=>{
   if(!vc.members.some(m=>!m.user.bot))s.empty=(s.empty||0)+5
   else s.empty=0
   if(!s.dedicated&&(s.empty>=60||voiceRoom.guild.members.me?.voice.channelId!==vc.id))return close(s,'Left the voice channel.')
   if(paused(s))s.idle=(s.idle||0)+5
   else {s.idle=0;render(s)}
   if(s.idle>=600)close(s,'Queue cleared after 10 minutes paused.')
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
 let s=sessions.get(roomKey(guild,user))
 const button=i.isButton()
 const modal=i.isModalSubmit()
 const paging=button&&i.customId.startsWith('page:')
 let cmd=modal||button?i.customId.split(':')[2]:i.commandName
 const lounge=(button||modal)&&i.customId.split(':')[1]==='main'
 if((button||modal)&&!lounge&&(i.customId.split(':')[1]!==s?.id||button&&!paging&&i.message.id!==s?.message?.id))return 'That panel is no longer active.'
 if(cmd==='help')return 'Join voice → Upload audio or Play link → Open player. Use Queue to see upcoming requests. Files up to 15 MB: MP3, WAV, M4A, Ogg or FLAC. Use a Discord attachment link or an approved direct file link. Spotify and YouTube pages do not stream here.'
 const upload=modal&&cmd==='upload'
 if(upload)cmd='play'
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
  const file=upload?i.fields.getUploadedFiles('audio',true).first():!modal&&cmd==='play'&&i.options.getAttachment('file')
  const query=file?file.url:modal?i.fields.getTextInputValue('query'):i.options.getString(list?'list':'song',true)
  let voiceBot
  const ready=()=>{
   voiceBot=chooseVoice(guild,vc,policy)
   if(!voiceBot)return 'No player available here. Check room access, Connect and Speak permissions, or try again when a player is free.'
  }
  const known=lookup(list?playlists:tracks,query)
  const page=!known&&streamPage(query)
  if(page)return page
  const problem=ready()
  if(problem&&!s)return problem
  const url=!list&&mediaURL(query,env.AUDIO_BASES)
  const item=url?await receive(url):known
  if(!item)return list?'Use a configured playlist title or playlist link.':'Use /play file with audio you can share, a Discord audio attachment link or an approved direct audio URL. Streaming app pages do not supply a playable file.'
  s=sessions.get(vc.id)
  if(roomKey(guild,user)!==vc.id||(!s&&ready())){release(item);return 'Room availability changed. Try again.'}
  const items=(list?item.tracks.map(id=>index.get(id)):[item]).map(t=>({...t,by:i.user.username}))
  if(items.length>200)return 'Choose a playlist with up to 200 tracks.'
  try{
   if(!s)s=await connect(guild,vc,items,voiceBot)
   else{
    s.add(items,cmd==='pnext')
    for(const t of items)if(t.temporary)s.files.add(t)
    if(s.joining)await s.ready
   }
  }catch(e){release(item);throw e}
  if(s.closed)return 'Playback ended.'
  if(!s.message&&!s.replacing)await show(s,i.channel)
  else render(s)
  return 'Added '+items.length+' track(s) • '+item.title
 }
 if(!s?.current)return cmd==='nowplaying'?home(policy?.voice):'Your room is quiet. Choose Upload audio or Play link in the music lounge.'
 if(cmd==='queue')return queueView(s)
 if(cmd==='nowplaying'){await show(s,i.channel);return 'Player opened here.'}
 if(cmd==='favorite'){
  if(s.current.temporary)return 'Temporary audio files are removed after playback. Save your original file instead.'
  const args=[guild.id,user,s.current.id]
  if(db.prepare('DELETE FROM fav WHERE g=? AND u=? AND t=?').run(...args).changes)return 'Removed from favorites.'
  db.prepare('INSERT INTO fav VALUES(?,?,?)').run(...args)
  return 'Saved to /favorites.'
 }
 if(cmd==='toggle')cmd=paused(s)?'resume':'pause'
 const pos=position(s)
 switch(cmd){
  case 'stop':close(s);return s.dedicated?'Queue cleared. Player standing by.':'Stopped and disconnected.'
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
 if(!(i.isChatInputCommand()||i.isButton()&&/^(music|page|home):/.test(i.customId)||i.isModalSubmit()&&i.customId.startsWith('request:')))return
 try{
  const installed=i.inCachedGuild()&&i.authorizingIntegrationOwners?.['0']===i.guildId
  const policy=installed&&channelPolicy(i.guild,env)
  if(policy&&policy.text!==i.channelId)return await i.reply({content:'Use <#'+policy.text+'> for DHWANI commands.',flags:MessageFlags.Ephemeral})
  if(installed&&i.isButton()&&i.customId==='home:main:upload')return await i.showModal(uploadDialog())
  if(installed&&i.isButton()&&/:(add|addlist)$/.test(i.customId)){
   const s=sessions.get(roomKey(i.guild,i.user.id)),list=i.customId.endsWith(':addlist')
   const lounge=i.customId.startsWith('home:')
   if(!lounge&&(!s||s.message?.id!==i.message.id))return await i.reply({content:'Open the latest player.',flags:MessageFlags.Ephemeral})
   return await i.showModal({title:list?'Add playlist':'Add song',custom_id:'request:'+(lounge?'main':s.id)+':'+(list?'playlist':'play'),
    components:[{type:1,components:[{type:4,style:1,custom_id:'query',label:list?'Playlist title or mapped link':'Audio file link or title',required:true,max_length:1500}]}]})
  }
  const paging=i.isButton()&&i.customId.startsWith('page:')
  if(paging)await i.deferUpdate()
  else await i.deferReply({flags:MessageFlags.Ephemeral})
  if(i.isChatInputCommand()&&browsable(i.commandName)){
   const list=i.commandName==='playlist'
   const query=i.options.getString(list?'list':'song')
   const file=!list&&i.options.getAttachment('file')
   if(!installed&&file)return await i.editReply('Join a voice channel in a server with DHWANI installed.')
   if(!query&&!file&&!list&&!tracks.length)return await i.editReply('Join voice and choose /play file to attach your audio, or paste an approved audio URL into /play song.')
   if((!query&&!file)||!installed)return await i.editReply(browse(i.commandName,list?playlists:tracks,query))
  }
  if(!installed)return await i.editReply('Voice controls need a server installation of DHWANI.')
  let result
  try{result=await handle(i)}catch(e){
   result=/^(Queue limit|No previous|Could not join|Audio started|Audio cache|Audio unavailable|Opening the player)/.test(e.message)?e.message:'Playback failed. Check voice access and try again.'
   console.error('Player error',e.name,e.code)
  }
  await i.editReply(typeof result==='string'?{content:result.slice(0,1900),allowedMentions:{parse:[]},embeds:[],components:[]}:result)
 }catch(e){console.error('Interaction error',e.code)}
})
// Test the deployed codecs without sending any audio to Discord.
async function checkAudio(){
 const path=join(tmpdir(),'dhwani-check-'+randomUUID()+'.wav')
 try{
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','anullsrc=r=48000:cl=stereo','-t','0.2',path],{timeout:5000})
  const duration=execFileSync('ffprobe',['-v','error','-format_whitelist','mp3,wav,flac,ogg,mov','-show_entries','format=duration','-of','csv=p=0',path],{timeout:5000})
  if(!(Number(duration)>0))throw Error()
  const child=spawn('ffmpeg',['-nostdin','-v','error','-protocol_whitelist','file,pipe','-i',path,'-vn','-af','atempo=1','-ar','48000','-ac','2','-f','s16le','pipe:1'],{stdio:['ignore','pipe','ignore']})
  const resource=createAudioResource(child.stdout,{inputType:StreamType.Raw,inlineVolume:true})
  let packets=0
  for await(const chunk of resource.playStream)if(chunk.length)packets++
  if(!packets)throw Error()
  console.log('Audio check passed: WAV to Opus',packets)
 }catch(e){console.warn('Audio check failed',e.code||e.name)}
 finally{try{unlinkSync(path)}catch{}}
}
client.once(Events.ClientReady,async()=>{
 try{
  if(client.user.id!==(env.APP_ID||'1586812808077648077'))throw Error('Unexpected application')
  const path='/applications/'+client.user.id+'/commands'
  const live=await client.rest.get(path)
  const matches=(wanted,actual)=>{
   if(Array.isArray(wanted))return Array.isArray(actual??[])&&wanted.length===(actual??[]).length&&wanted.every((v,k)=>matches(v,actual[k]))
   if(wanted&&typeof wanted==='object')return Object.entries(wanted).every(([k,v])=>matches(v,actual?.[k]))
   return wanted===actual||(wanted===false&&actual==null)
  }
  for(const command of commands){
   const existing=live.find(c=>c.name===command.name&&c.type===1)
   if(!matches(command,existing))await client.rest.post(path,{body:command})
  }
  checkAudio()
  startPlayers()
  updateActivity()
  setInterval(updateActivity,20000).unref()
  console.log('DHWANI ready. Registered',commands.length,'commands.')
  publishHome().catch(e=>console.warn('Music lounge error',e.code))
 }catch(e){console.error('Check APP_ID and command setup',e.code);process.exit(1)}
})
client.on(Events.GuildDelete,g=>{for(const s of sessions.values())if(s.guild.id===g.id)close(s)})
for(const sig of ['SIGTERM','SIGINT'])process.once(sig,()=>{
 for(const s of sessions.values())close(s,'Player restarting.')
 for(const conn of standby.values())if(conn.state.status!==V.Destroyed)conn.destroy()
 for(const worker of players.values())worker.destroy()
 client.destroy();db.close()
})
client.login(env.DISCORD_TOKEN).catch(()=>{console.error('Discord login failed. Check the token.');process.exit(1)})
