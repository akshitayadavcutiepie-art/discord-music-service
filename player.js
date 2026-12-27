export const commands = [
 ['play','Play a title or a linked library track','song'],
 ['pnext','Play this track next','song'],
 ['playlist','Queue a library playlist by name or link','list'],
 ['queue','See the queue and your position'],['nowplaying','Show the controls here'],
 ['pause','Pause playback'],['resume','Continue playback'],['skip','Advance to the next track'],
 ['previous','Replay the previous track'],['stop','Clear the queue and disconnect'],
 ['volume','Set volume from 0 to 100%','percent',0,100],
 ['speed','Set playback speed from 0.5 to 2 times','rate',0.5,2],
 ['seek','Jump to a position in seconds','seconds',0,86400],
 ['loop','Toggle repeat for this track'],['autoplay','Toggle library radio after the queue ends'],
 ['shuffle','Mix upcoming tracks'],['favorite','Save or unsave the current track'],
 ['favorites','List your saved tracks in this server']
].map(([name,description,key,min,max])=>({name,description,contexts:[0],integration_types:[0],
 options:key?[{name:key,description,type:min==null?3:key==='rate'?10:4,required:true,
 ...(min==null?{max_length:300}:{min_value:min,max_value:max})}]:[]}))
export const rows=[
 [['previous','⏮','Prev'],['toggle','⏸','Pause'],['skip','⏭','Skip']],
 [['stop','⏹','Stop'],['queue','📋','Queue'],['favorite','❤️','Fav']],
 [['down','🔉','Vol−'],['up','🔊','Vol+'],['loop','🔁','Loop']],
 [['autoplay','♾️','Auto'],['back','⏪','−10s'],['forward','⏩','+10s'],['faster','⚡','Speed']]
]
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
   style:action==='stop'?4:['loop','autoplay'].includes(action)&&s[action]?3:2}
 })}))
 return {allowedMentions:{parse:[]},components:controls,embeds:[{
  color:paused?0xf1b65a:0xee496a,author:{name:paused?'⏸  Paused':'🎧  Now playing'},
  title:t.title.slice(0,220),description:'**'+(t.artist||'Unknown artist').slice(0,100)+'**',
  ...(t.cover?.startsWith('https://')?{thumbnail:{url:t.cover}}:{}),
  fields:[{name:'Playback',value:s.volume+'% volume   ·   '+s.rate+'× speed   ·   '+s.pending.length+' up next'},
  {name:'Modes',value:'Loop '+(s.loop?'on':'off')+'   ·   Autoplay '+(s.autoplay?'on':'off')},
  {name:'Position  •  '+clock(t.duration),value:'`'+progress(pos,t.duration)+'`'}],
  footer:{text:brand+'  •  '+(t.by?'Requested by '+t.by:'Library radio')}
 }]}
}
