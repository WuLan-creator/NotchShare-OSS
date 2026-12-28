// Single layout contract shared by Electron, the React editor and the island.
// Coordinates start at the top left. Only the item id and its origin are saved.
export const GRID=4
export const engines=['bing','google','baidu','duckduckgo']
export const suites=['download','software','translate','fileService','encodingService','networkService','fileCompression','formatFactory']
export const apps=['mail','calculator','worldClock','urlFavorites','note','timer','toolbox',...suites]
export const widgets={
  mail2:['mail',2,2],mail4:['mail',4,2],
  favorites2:['urlFavorites',2,2],search4:['urlFavorites',4,2],
  software2:['software',2,2],software4:['software',4,2],
  calculator2:['calculator',2,2],clock2:['worldClock',2,2],
  note2:['note',2,2],noteTall:['note',2,4],noteWide:['note',4,2],timer2:['timer',2,2]
}
export const catalog=[...apps,...Object.keys(widgets)]
export function tile(id){
  if(typeof id!=='string'||!catalog.includes(id))return null
  const [app,w,h]=Object.hasOwn(widgets,id)?widgets[id]:[id,1,1]
  return {app,w,h}
}
export function initialGrid(){
  return [
    {id:'search4',x:0,y:0},
    {id:'calculator',x:0,y:2},{id:'worldClock',x:1,y:2},
    {id:'note',x:0,y:3},{id:'timer',x:1,y:3}
  ]
}
export function cells(item){
  const dims=tile(item?.id)
  if(!dims)return []
  const {x,y}=item,{w,h}=dims
  if(!Number.isInteger(x)||!Number.isInteger(y)||x<0||y<0||x+w>GRID||y+h>GRID)return []
  return Array.from({length:w*h},(_,i)=>x+i%w+GRID*(y+Math.floor(i/w)))
}
export function validGrid(items){
  if(!Array.isArray(items)||items.length>GRID*GRID)return false
  const ids=new Set(), taken=new Set()
  for(const item of items){
    const spots=cells(item)
    if(!spots.length||Object.keys(item).length!==3||ids.has(item.id))return false
    ids.add(item.id)
    for(const n of spots){
      if(taken.has(n))return false
      taken.add(n)
    }
  }
  return true
}
// Never silently evict a placed tile. A move onto one equally sized item
// exchanges their positions. A drop from the drawer must fit an empty area.
export function placement(items,id,x,y){
  const dest={id,x,y},spots=cells(dest)
  const old=items.find(item=>item.id===id)
  const rest=items.filter(item=>item.id!==id)
  const collisions=rest.filter(item=>cells(item).some(n=>spots.includes(n)))
  const refuse=()=>({next:null,spots,blocked:collisions.flatMap(cells).filter(n=>spots.includes(n)),collisions})
  if(!spots.length)return refuse()
  if(collisions.length){
    const swap=collisions[0],a=tile(id),b=tile(swap.id)
    if(!old||collisions.length!==1||a.w!==b.w||a.h!==b.h)return refuse()
    rest[rest.indexOf(swap)]={id:swap.id,x:old.x,y:old.y}
  }
  const next=[...rest,dest].sort((a,b)=>a.y-b.y||a.x-b.x)
  return validGrid(next)?{next,spots,blocked:[],collisions}:refuse()
}
export function place(items,id,x,y){
  return placement(items,id,x,y).next
}
export function firstFit(items,id){
  if(items.some(item=>item.id===id))return null
  for(let i=0;i<GRID*GRID;i++){
    const next=place(items,id,i%GRID,Math.floor(i/GRID))
    if(next)return next
  }
  return null
}
export function timerText(timer,now=Date.now()){
  const left=timer?.deadline?timer.deadline-now:timer?.remaining??1500000
  const sec=Math.ceil(Math.max(0,left)/1000)
  return String(Math.floor(sec/60)).padStart(2,'0')+':'+String(sec%60).padStart(2,'0')
}
