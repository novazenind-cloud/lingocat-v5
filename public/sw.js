const nameCache='lingocat-v5'
const root=new URL('./',self.location.href).href
const files=['./','v5.js','app.webmanifest','cat180.png','cat192.png','cat512.png'].map(f=>new URL(f,root).href)
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()))
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 for(const key of await caches.keys())if(key.startsWith('lingocat-')&&key!==nameCache)await caches.delete(key)
 await self.clients.claim()
})()))
self.addEventListener('fetch',event=>{
 const req=event.request,u=new URL(req.url)
 if(req.method!=='GET'||u.origin!==self.location.origin)return
 const url=req.mode==='navigate'&&[root,root+'index.html'].includes(u.origin+u.pathname)?root:req.url
 if(!files.includes(url))return
 event.respondWith((async()=>{
 const cache=await caches.open(nameCache)
 const cached=await cache.match(url,{ignoreVary:true})
 if(url===root){try{
 const res=await fetch(req,{signal:AbortSignal.timeout(3800)})
 if(res.ok&&!res.redirected&&(await res.clone().text()).includes('id="cat"'))return res
 }catch{}
 }
 return cached||fetch(req)
 })())
})
