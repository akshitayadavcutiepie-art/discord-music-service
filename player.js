export const commands = [
 ['play','Play your audio attachment, approved direct link or library title','song'],
 ['pnext','Play this track next','song'],
 ['playlist','Browse playlists or queue one in server voice','list'],
 ['queue','See the queue and your position'],['nowplaying','Show the controls here'],
 ['pause','Pause playback'],['resume','Continue playback'],['skip','Advance to the next track'],
 ['previous','Replay the previous track'],['stop','Stop playback and clear this room’s queue'],
 ['volume','Set volume from 0 to 100%','percent',0,100],
 ['speed','Set playback speed from 0.5 to 2 times','rate',0.5,2],
 ['seek','Jump to a position in seconds','seconds',0,86400],
 ['loop','Toggle repeat for this track'],['autoplay','Toggle library radio after the queue ends'],
 ['shuffle','Mix upcoming tracks'],['favorite','Save or unsave the current track'],
 ['favorites','List your saved tracks in this server']
].map(([name,description,key,min,max])=>({name,description,...(browsable(name)?
 {contexts:[0,1,2],integration_types:[0,1]}:{contexts:[0],integration_types:[0]}),
 options:key?[{name:key,description,type:min==null?3:key==='rate'?10:4,required:!browsable(name),
 ...(min==null?{max_length:300}:{min_value:min,max_value:max})}]:[]}))
export function browsable(name){return name==='play'||name==='playlist'}
commands[0].options.push({name:'file',type:11,description:'Audio you may share in voice, up to 15 MB',required:false})
for(const c of commands.filter(c=>['play','pnext'].includes(c.name)))c.options[0].max_length=1500
export function playerSlot(policy,room){
 const n=policy?.voice.indexOf(room)??-1
 return n>=0&&n<5?n+1:0
}
export function streamPage(input){
 let u
 try{u=new URL(input)}catch{return null}
 if(u.username||u.password||u.port||u.protocol!=='https:')return null
 let name,url
 if(u.hostname==='open.spotify.com'){
  const path=u.pathname.match(/^\/(?:intl-[a-z-]+\/)?(track|playlist|album)\/([A-Za-z0-9]{22})\/?$/)
  if(!path)return null
  name='Spotify';url='https://open.spotify.com/'+path[1]+'/'+path[2]
 }else if(['youtu.be','youtube.com','www.youtube.com','m.youtube.com','music.youtube.com'].includes(u.hostname)){
  const v=u.hostname==='youtu.be'?u.pathname.slice(1):u.searchParams.get('v')||u.pathname.match(/^\/(?:shorts|live)\/([\w-]+)/)?.[1]
  const list=u.searchParams.get('list')
  name='YouTube'
  if(/^[\w-]{11}$/.test(v||''))url='https://www.youtube.com/watch?v='+v
  else if(/^[\w-]{8,90}$/.test(list||''))url='https://www.youtube.com/playlist?list='+list
  else return null
 }else return null
 return {content:name+' shared a page, not a direct audio file. Open it below or upload an audio file you can share in voice.',
  components:[{type:1,components:[{type:2,style:5,label:'Open '+name,url},control('upload','Upload audio',1)]}]}
}
export function audioURL(input,allowed=''){
 let url
 try{url=new URL(input)}catch{return null}
 if(url.protocol!=='https:'||url.port||url.username||url.password||url.hash)return null
 const cdn=url.hostname==='cdn.discordapp.com'&&/^\/attachments\/\d+\/\d+\/[^/]+$/.test(url.pathname)
 const approved=allowed.split(',').some(prefix=>{
  try{
   const root=new URL(prefix.trim())
   return root.origin===url.origin&&root.pathname.endsWith('/')&&url.pathname.startsWith(root.pathname)&&!/%(?:2f|5c|25|2e)/i.test(url.pathname)
  }catch{return false}
 })
 return (cdn||approved)&&/\.(mp3|wav|flac|ogg|opus|m4a)$/i.test(url.pathname)?url:null
}
export function browse(name,items,query){
 const list=name==='playlist'
 const found=query?[lookup(items,query)].filter(Boolean):items.slice(0,12)
 const lines=found.map(t=>list?'♫  '+t.title+'  ·  '+t.tracks.length+' tracks':'♪  '+t.title+'  ·  '+(t.artist||'Unknown artist'))
 return {embeds:[{color:0xf43e87,title:list?'DHWANI  /  Playlists':'DHWANI  /  Library',
  description:(lines.join('\n')||(query?'No match in this library.':'The library is empty.')).slice(0,3000),
  footer:{text:'To listen, join a server voice channel and use /'+name+' with a title.'}}]}
}
export const rows=[
 [['add','➕','Add song'],['addlist','🎶','Add playlist']],
 [['previous','⏮','Prev'],['toggle','⏸','Pause'],['skip','⏭','Skip']],
 [['stop','⏹','Stop'],['queue','📋','Queue'],['favorite','❤️','Fav']],
 [['down','🔉','Vol−'],['up','🔊','Vol+'],['loop','🔁','Loop']],
 [['autoplay','♾️','Auto'],['back','⏪','−10s'],['forward','⏩','+10s'],['faster','⚡','Speed']]
]
const control=(action,label,style=2)=>({type:2,custom_id:'home:main:'+action,label,style})
const links=()=>[
 {type:2,style:5,label:'Add DHWANI',url:'https://discord.com/oauth2/authorize?client_id=1586812808077648077'},
 {type:2,style:5,label:'Player guide',url:'https://github.com/akshitayadavcutiepie-art/discord-music-service#readme'}
]
export function home(rooms=[]){
 return {allowedMentions:{parse:[]},embeds:[{
  color:0xf43e87,title:'DHWANI  /  Music lounge',
  thumbnail:{url:'https://raw.githubusercontent.com/akshitayadavcutiepie-art/discord-music-service/main/dhwani.png'},
  description:'**Join a voice room, then choose your audio.**\nUpload a file or paste an approved audio link. If music is playing, your request joins the queue.',
  fields:rooms.length?[{name:'Voice rooms',value:rooms.slice(0,5).map(id=>'<#'+id+'>').join('  ·  ')}]:[],
  footer:{text:'Share only audio you have permission to play.'}
 }],components:[
  {type:1,components:[control('upload','Upload audio',1),control('add','Play link',3),control('addlist','Playlist')]},
  {type:1,components:[control('nowplaying','Open player'),control('queue','Queue'),control('shuffle','Shuffle'),control('favorites','Favorites')]},
  {type:1,components:[control('help','How to play'),...links()]}
 ]}
}
export function uploadDialog(){
 return {title:'Play audio',custom_id:'request:main:upload',components:[
  {type:18,label:'Choose one audio file',description:'Up to 15 MB. Use audio you may share.',component:{type:19,custom_id:'audio',min_values:1,max_values:1,required:true}}
 ]}
}
export function key(s){
 s=s.trim()
 if(!/^https?:/i.test(s))return s.toLowerCase()
 try{
  const u=new URL(s)
  if(['youtube.com','www.youtube.com','music.youtube.com','m.youtube.com','youtu.be'].includes(u.hostname)){
   const v=u.hostname==='youtu.be'?u.pathname.slice(1):u.searchParams.get('v')
   if(v)return 'yt:'+v
   if(u.searchParams.has('list'))return 'list:'+u.searchParams.get('list')
  }
  if(u.hostname==='open.spotify.com')return 'sp:'+u.pathname.replace(/^\/intl-[^/]+/,'')
 }catch{}
 return s
}
export function lookup(entries,query){
 const q=key(query)
 if(!q)return
 return entries.find(t=>[t.id,t.title,...(t.links||[])].some(v=>v&&key(v)===q))||
 (/^https?:/i.test(query.trim())?undefined:entries.find(t=>[t.title,t.artist].some(v=>v?.toLowerCase().includes(q))))
}
export class Queue{
 pending=[];history=[];current=null;loop=false;autoplay=false;rate=1;volume=80
 add(tracks,next=false){
  if(this.pending.length+tracks.length>200)throw Error('Queue limit is 200 upcoming tracks.')
  next?this.pending.unshift(...tracks):this.pending.push(...tracks)
 }
 move(action,library){
  if(action==='previous'){
   if(!this.history.length)throw Error('No previous track yet.')
   if(this.current)this.pending.unshift(this.current)
   return this.current=this.history.pop()
  }
  if(action==='end'&&this.loop&&this.current)return this.current
  const last=this.current
  if(last&&action!=='error'){this.history.push(last);if(this.history.length>30)this.history.shift()}
  this.current=this.pending.shift()
  if(!this.current&&this.autoplay&&action!=='error'){
   const choices=library.filter(t=>t.id!==last?.id)
   this.current=choices[Math.floor(Math.random()*choices.length)]||last
  }
  return this.current
 }
 shuffle(){
  for(let i=this.pending.length-1;i>0;i--){
   const j=Math.floor(Math.random()*(i+1))
   ;[this.pending[i],this.pending[j]]=[this.pending[j],this.pending[i]]
  }
 }
}
export const clock=n=>Math.floor(n/60)+':'+String(Math.floor(n%60)).padStart(2,'0')
export function progress(pos,total){
 const n=Math.floor(16*Math.max(0,Math.min(pos/total,1)))
 return clock(pos)+'  '+'▰'.repeat(n)+'▱'.repeat(16-n)+'  −'+clock(Math.max(0,total-pos))
}
export function panel(s,pos,paused,brand){
 const t=s.current
 const controls=rows.map(row=>({type:1,components:row.map(([action,icon,label])=>{
  if(action==='toggle'&&paused){icon='▶️';label='Resume'}
  if(action==='faster')label=s.rate+'×'
  return {type:2,custom_id:'music:'+s.id+':'+action,label,emoji:{name:icon},
   disabled:action==='previous'&&!s.history.length,
   style:action==='stop'?4:action==='toggle'?1:['loop','autoplay'].includes(action)&&s[action]?3:2}
 })}))
 controls[0].components.push(...links())
 return {allowedMentions:{parse:[]},components:controls,embeds:[{
  color:paused?0xffad63:0xf43e87,author:{name:brand+(paused?'   /   Paused':'   /   Now playing')},
  title:t.title.slice(0,220),description:'**'+(t.artist||'Unknown artist').slice(0,100)+'**'+(s.vc?'\n<#'+s.vc.id+'>':''),
  thumbnail:{url:t.cover?.startsWith('https://')?t.cover:'https://raw.githubusercontent.com/akshitayadavcutiepie-art/discord-music-service/main/dhwani.png'},
  fields:[{name:'Volume',value:s.volume+'%',inline:true},{name:'Speed',value:s.rate+'×',inline:true},
  {name:'Queue',value:s.pending.length+' waiting',inline:true},
  {name:'Up next',value:s.loop?'Repeating this track':s.pending[0]?.title?.slice(0,140)||(s.autoplay?'Library radio':'Add a track with /pnext')},
  {name:'Position  •  '+clock(t.duration),value:'`'+progress(pos,t.duration)+'`'}],
  footer:{text:brand+'  •  '+(t.by?'Requested by '+t.by:'Library radio')}
 }]}
}

export function channelPolicy(guild,env){
 const text=env.MUSIC_TEXT?.trim()
 const voice=(env.MUSIC_VOICE||'').split(',').map(x=>x.trim()).filter(Boolean)
 if(!text||![text,...voice].some(id=>guild.channels.cache.has(id)))return null
 return {text,voice}
}

export function queueView(s,page=0){
 const size=8, pages=Math.max(1,Math.ceil(s.pending.length/size))
 page=Math.max(0,Math.min(page,pages-1))
 const start=page*size
 const lines=s.pending.slice(start,start+size).map((t,k)=>
  '**'+(start+k+1)+'.** '+t.title.slice(0,100)+'  ·  `'+clock(t.duration)+'`\n'+(t.by||'Library radio'))
 const nav=(label,n,disabled=false)=>({type:2,style:2,label,disabled,custom_id:'page:'+s.id+':'+n+':'+label})
 return {embeds:[{color:0xf43e87,title:'DHWANI  /  Queue'+(s.vc?' • '+s.vc.name.slice(0,80):''),
  description:'**Playing now**  '+s.current.title.slice(0,140)+'\n\n'+(lines.join('\n\n')||'No requests yet. Choose **Add song** on the player.'),
  footer:{text:s.pending.length+' waiting  •  Page '+(page+1)+' of '+pages}}],
  components:[{type:1,components:[nav('Back',page-1,page===0),nav('Refresh',page),nav('Next',page+1,page+1===pages)]}]}
}

async function retire(msg){
 if(!msg)return
 try{await msg.delete()}catch{await msg.edit({content:'Playback moved to the new player.',embeds:[],components:[]}).catch(()=>{})}
}
export async function replacePanel(s,channel,build){
 const version=s.version=(s.version||0)+1
 s.replacing=true
 try{
  const next=await channel.send(build())
  if(s.closed||version!==s.version){await retire(next);return}
  const old=s.message
  s.message=next
  s.channel=channel
  await retire(old)
 }finally{if(version===s.version)s.replacing=false}
}

// Only a library configured by the operator can supply a page and its audio.
export function mediaURL(input,allowed=''){
 const direct=audioURL(input,allowed)
 if(direct)return direct
 try{
  const page=new URL(input)
  if(page.hash||page.hostname==='cdn.discordapp.com'||streamPage(input))return null
  const probe=new URL(page)
  probe.pathname+='.mp3'
  return audioURL(probe,allowed)?page:null
 }catch{return null}
}
export async function resolveMedia(source,allowed='',request=fetch){
 if(!mediaURL(source,allowed))throw Error('Unapproved URL')
 const opts={redirect:'error',signal:AbortSignal.timeout(18000)}
 let response=await request(source,opts)
 if(!response.ok)throw Error('Unavailable')
 if(/^text\/html\b/i.test(response.headers.get('content-type')||'')){
  if(source.hostname==='cdn.discordapp.com')throw Error('Expected attachment')
  let html='',size=0
  const decoder=new TextDecoder()
  for await(const bytes of response.body){
   if((size+=bytes.length)>262144)throw Error('Page too large')
   html+=decoder.decode(bytes,{stream:true})
  }
  html+=decoder.decode()
  const tag=html.match(/<audio\b[^>]*>/i)?.[0]
  const nested=html.match(/<audio\b[^>]*>\s*(<source\b[^>]*>)/i)?.[1]
  const src=[tag,nested].map(t=>t?.match(/\ssrc\s*=\s*["']([^"']+)["']/i)?.[1]).find(Boolean)
  if(!src)throw Error('No audio')
  const target=new URL(src.replaceAll('&amp;','&'),source)
  if(target.origin!==source.origin||!audioURL(target,allowed))throw Error('Unapproved media')
  source=target
  response=await request(source,opts)
 }
 return {source,response}
}
