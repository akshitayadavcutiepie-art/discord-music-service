import test from 'node:test'
import assert from 'node:assert/strict'
import {commands,Queue,panel,lookup,progress,key,browse} from './player.js'
const a={id:'a',title:'First',artist:'Example',duration:200,links:['https://open.spotify.com/track/Ab','https://youtu.be/abcd']}
const b={id:'b',title:'Second',duration:180}
const c={id:'c',title:'Third',duration:90}
test('18 unique commands with personal browsing only for play and playlist',()=>{
 assert.equal(new Set(commands.map(c=>c.name)).size,18)
 assert.ok(commands.every(c=>c.contexts[0]===0&&c.integration_types[0]===0))
 assert.deepEqual(commands.filter(c=>c.integration_types.includes(1)).map(c=>c.name),['play','playlist'])
 assert.ok(commands.filter(c=>c.contexts.includes(1)).every(c=>!c.options[0].required))
})
test('personal browsing only shows public metadata',()=>{
 const t={...a,path:'/private/file',by:'private'}
 const view=browse('play',[t],'first')
 assert.match(view.embeds[0].description,/First/)
 assert.doesNotMatch(JSON.stringify(view),/private/)
 assert.match(browse('playlist',[{title:'Set',tracks:['a','b']}]).embeds[0].description,/2 tracks/)
})
test('library matches aliases only',()=>{
 for(const alias of ['first','EXAMPLE','https://open.spotify.com/track/Ab?si=x','https://www.youtube.com/watch?v=abcd'])assert.equal(lookup([a],alias),a)
 assert.equal(lookup([a],'https://unknown.example/first'),undefined)
 assert.equal(key('https://www.youtube.com/playlist?list=123&si=x'),'list:123')
})
test('independent queues and previous',()=>{
 const s=new Queue(),other=new Queue()
 s.add([a,b]);s.move('start');s.add([c],true)
 assert.equal(s.move('skip'),c);assert.equal(s.move('previous'),a)
 assert.deepEqual(s.pending,[c,b]);assert.deepEqual(other.pending,[])
 assert.throws(()=>s.add(Array(199).fill(b)))
})
test('repeat, skip, autoplay and errors',()=>{
 const s=new Queue()
 s.add([a,b]);s.move('start');s.loop=true
 assert.equal(s.move('end'),a);assert.equal(s.move('skip'),b)
 s.loop=false;s.autoplay=true
 assert.equal(s.move('end',[a,b]),a)
 assert.equal(s.move('error',[a,b]),undefined)
})
test('panel has favorite, pause/resume, seek and speed buttons',()=>{
 const s=Object.assign(new Queue(),{id:'test',current:a,rate:1.5})
 const p=panel(s,100,true,'DHWANI')
 assert.match(p.embeds[0].footer.text,/^DHWANI/)
 const labels=p.components.flatMap(r=>r.components.map(b=>b.label))
 for(const l of ['Fav','Resume','−10s','+10s','1.5×'])assert.ok(labels.includes(l))
 assert.equal(labels.length,17)
 assert.ok(labels.includes('Add song')&&labels.includes('Add playlist'))
 assert.ok(progress(100,200).includes('▰'.repeat(8)+'▱'.repeat(8)))
 assert.ok(progress(200,200).endsWith('−0:00'))
})
test('shuffle preserves upcoming tracks',()=>{
 const s=new Queue();s.add([a,b,c]);s.shuffle()
 assert.deepEqual(s.pending.map(t=>t.id).sort(),['a','b','c'])
})
import {replacePanel,channelPolicy,queueView} from './player.js'
import {audioURL,playerSlot} from './player.js'
import {home,uploadDialog} from './player.js'
import {streamPage} from './player.js'
test('external pages open only on provider domains and strip tracking data',()=>{
 assert.equal(streamPage('https://youtu.be/abcdefghijk?si=private').components[0].components[0].url,'https://www.youtube.com/watch?v=abcdefghijk')
 assert.equal(streamPage('https://open.spotify.com/track/1234567890123456789012?si=opaque').components[0].components[0].label,'Open Spotify')
 assert.equal(streamPage('https://youtube.com.example/watch?v=abcdefghijk'),null)
})
test('interactive lounge and live player fit Discord limits',()=>{
 for(const view of [home(['1','2']),panel(Object.assign(new Queue(),{current:a,id:'u'}),1,false,'DHWANI')]){
  assert.ok(view.components.length<=5)
  assert.ok(view.components.every(r=>r.components.length<=5))
  const buttons=view.components.flatMap(r=>r.components)
  assert.equal(buttons.filter(b=>b.style===5&&b.url.startsWith('https://')).length,2)
  assert.ok(buttons.every(b=>b.style===5?!b.custom_id:!!b.custom_id))
 }
 assert.equal(uploadDialog().components[0].component.type,19)
})
test('five isolated player slots and unassigned fallback',()=>{
 const policy={voice:['a','b','c','d','e']}
 assert.deepEqual(policy.voice.map(id=>playerSlot(policy,id)),[1,2,3,4,5])
 assert.equal(playerSlot(null,'x'),0)
 assert.equal(playerSlot(policy,'x'),0)
})
test('attachment or exact operator-approved path only',()=>{
 const base='https://studio.example/audio/'
 assert.ok(audioURL('https://cdn.discordapp.com/attachments/1/2/song.mp3?ex=1'))
 assert.ok(audioURL(base+'recording.flac',base))
 for(const url of ['http://studio.example/audio/a.mp3',base+'../a.mp3',base+'a.txt','https://studio.example.evil/audio/a.mp3','https://127.0.0.1/a.mp3','https://cdn.discordapp.com/x.mp3','https://open.spotify.com/track/test'])assert.equal(audioURL(url,base),null)
 assert.equal(commands[0].options[1].type,11)
})
test('replace only after successful send, stale sends clean up themselves',async()=>{
 const events=[]
 const msg=id=>({id,delete:async()=>events.push('delete '+id)})
 const s={message:msg('old')}
 await assert.rejects(replacePanel(s,{send:async()=>{throw Error()}},()=>1))
 assert.equal(s.message.id,'old')
 let finish
 const slow=replacePanel(s,{send:()=>new Promise(r=>finish=r)},()=>1)
 await replacePanel(s,{send:async()=>{events.push('send');return msg('latest')}},()=>1)
 finish(msg('late'));await slow
 assert.equal(s.message.id,'latest')
 assert.deepEqual(events,['send','delete old','delete late'])
})
test('room configuration is scoped to the owning server',()=>{
 const env={MUSIC_TEXT:'text',MUSIC_VOICE:'one,two,three,four,five'}
 const guild={channels:{cache:new Set(['text'])}}
 assert.equal(channelPolicy(guild,env).voice.length,5)
 assert.equal(channelPolicy({channels:{cache:new Set(['other'])}},env),null)
})
test('duplicate requests keep attribution and paginate',()=>{
 const s=Object.assign(new Queue(),{id:'session',current:a})
 s.add(Array(8).fill({...a,by:'Alice'}))
 s.add([{...a,by:'Ben'}])
 assert.match(queueView(s,1).embeds[0].description,/Ben/)
 assert.match(queueView(s).embeds[0].description,/Alice/)
 assert.equal(s.pending.length,9)
 assert.equal(queueView(s,1).components[0].components[2].disabled,true)
})

import {resolveMedia,mediaURL} from './player.js'
test('approved library pages resolve audio without scripts or redirects',async()=>{
 const base='https://library.example/music/'
 for(const tag of ['<audio src="a.wav">','<audio><source src="a.wav"></audio>']){
  const calls=[]
  const out=await resolveMedia(new URL(base+'song'),base,async(u,opt)=>{
   assert.equal(opt.redirect,'error')
   calls.push(u.href)
   return calls.length===1?new Response(tag,{headers:{'content-type':'text/html'}}):new Response('fixture')
  })
  assert.deepEqual(calls,[base+'song',base+'a.wav'])
  assert.equal(await out.response.text(),'fixture')
 }
})
test('unapproved pages and off-library sources are rejected',async()=>{
 const base='https://library.example/music/'
 assert.equal(mediaURL('https://outside.example/song',base),null)
 for(const src of ['../private.wav','https://outside.example/file.wav','javascript:alert(1)']){
  let calls=0
  await assert.rejects(resolveMedia(new URL(base+'song'),base,async()=>{
   calls++
   return new Response('<audio src="'+src+'">',{headers:{'content-type':'text/html'}})
  }))
  assert.equal(calls,1)
 }
})
