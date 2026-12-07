export const esc = (s: string) => s.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]!);
export const cardPath="/assets/artifact-card-v1.png";
export const fontPath="/assets/artifact-card-font-v1.ttf";
export interface Card {title:string; url:string; image:string; alt:string}

export function publicHead(c:Card) {
  const entries={"og:site_name":"Artifact","og:type":"website","og:title":c.title,"og:url":c.url,"og:image":c.image,"og:image:alt":c.alt,"og:image:type":"image/png","og:image:width":"1200","og:image:height":"630",
    "twitter:card":"summary_large_image","twitter:title":c.title,"twitter:image":c.image,"twitter:image:alt":c.alt};
  return '<link rel="canonical" href="'+esc(c.url)+'">'+Object.entries(entries).map(([key,value])=>'<meta '+(key.startsWith("og:")?"property":"name")+'="'+key+'" content="'+esc(value)+'">').join("");
}

function clean(s:string,max:number){
  return Array.from(s.replace(/[\u0000-\u001f\u007f-\u009f\s]+/g," ").trim()).slice(0,max).join("");
}
function decode(s:string){
  return s.replace(/&(amp|lt|gt|quot|apos|nbsp|#\d{1,7}|#x[\da-f]{1,6});/gi,(all,key:string)=>{
    if(key.startsWith("#")){
      const n=key[1]?.toLowerCase()==="x"?parseInt(key.slice(2),16):Number(key.slice(1));
      return n>0 && n<=0x10ffff && !(n>=0xd800 && n<=0xdfff)?String.fromCodePoint(n):"";
    }
    return ({amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:" "} as Record<string,string>)[key.toLowerCase()] ?? all;
  });
}
// Only the opening 64 KiB is read, and nothing in the document is executed or fetched.
async function htmlFields(body:BodyInit){
  const fields:Record<string,string>={};
  const parser=new HTMLRewriter()
    .on("meta",{element(el){
      const key=(el.getAttribute("property") ?? el.getAttribute("name") ?? "").toLowerCase();
      if(key==="og:title" && !fields[key])fields[key]=decode(el.getAttribute("content") ?? "").slice(0,1024);
      if(key==="og:image" && !fields[key])fields[key]=(el.getAttribute("content") ?? "").slice(0,131072);
    }})
    .on("img",{element(el){const src=el.getAttribute("src");if(src && !fields.img)fields.img=src.slice(0,131072);}});
  for(const tag of ["title","h1"]){
    let capture=false;
    parser.on(tag,{element(el){capture=!fields[tag];el.onEndTag(()=>{capture=false;});},text(t){if(capture && (fields[tag]?.length ?? 0)<1024)fields[tag]=((fields[tag] ?? "")+t.text).slice(0,1024);}});
  }
  await parser.transform(new Response(body)).arrayBuffer();
  for(const tag of ["title","h1"])fields[tag]=decode(fields[tag] ?? "");
  return fields;
}
async function htmlHead(env:Env,obj:R2Object){
  if(obj.size<=0 || typeof HTMLRewriter==="undefined")return null;
  const source=await env.FILES.get(obj.key,{range:{offset:0,length:Math.min(obj.size,65536)}});
  if(!source)return null;
  try{return await htmlFields(source.body);}catch{return null;}
}
const raster=/\.(png|jpe?g|webp|gif)$/i;
const publicImage=/^\/public\/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\/preview$/;
const dataImage=/^data:image\/(?:png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/;

export async function cardTitle(env:Env,obj:R2Object,name:string){
  const fallback=clean(name.replace(/\.[\w]{1,10}$/,"").replace(/[-_]+/g," "),120) || "Untitled artifact";
  if(!/\.html?$/i.test(name))return fallback;
  const f=await htmlHead(env,obj);
  if(!f)return fallback;
  return clean(f["og:title"] || (f.title && !/^artifact$/i.test(f.title.trim()) ? f.title : f.h1) || fallback,120) || fallback;
}
// The first image of the artifact: its own bytes, an inline data URI, or an image already public on this host.
async function cardCover(env:Env,obj:R2Object,url:URL,name:string){
  if(raster.test(name)){
    const self=await env.FILES.get(obj.key);
    return self ? new Uint8Array(await self.arrayBuffer()) : null;
  }
  if(!/\.html?$/i.test(name))return null;
  const f=await htmlHead(env,obj);
  const candidate=f?.["og:image"] || f?.img;
  if(!candidate)return null;
  const inline=dataImage.exec(candidate.replace(/\s+/g,""));
  if(inline){
    try{return Uint8Array.from(atob(inline[1]),c=>c.charCodeAt(0));}catch{return null;}
  }
  let cover:URL;
  try{cover=new URL(candidate,url);}catch{return null;}
  if(cover.origin!==url.origin || cover.username || cover.password || cover.search || cover.hash || !publicImage.test(cover.pathname))return null;
  const photo=await env.FILES.head(cover.pathname.slice(1,-8));
  if(!photo || !raster.test(decodeURIComponent(photo.customMetadata?.name ?? "")))return null;
  const body=await env.FILES.get(photo.key);
  return body ? new Uint8Array(await body.arrayBuffer()) : null;
}

// 1200x630 paper (#f7f4e9) with a 16px forest (#205746) bar along the bottom, generated from brand/card-base.png.
const base="iVBORw0KGgoAAAANSUhEUgAABLAAAAJ2CAIAAADAIuwLAAAMKUlEQVR42u3XMQ0AIAwAwUqpGizgf2RvwloVLPSSU/Dbx60DAADAQCEBAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAGAIVQAAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAADKEKAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAEMoAQAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAABgCFUAAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAAAyhCgAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAABDKAEAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAYAhVAAAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAAGAIAQAAMIQAAAAYQgAAAAwhAAAAhhAAAABDCAAAgCEEAADAEAIAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAwhAAAABhCAAAADCEAAACGEAAAAEMIAACAIQQAAMAQAgAAYAgBAAAMoQoAAACGEAAAAEMIAADA50OYewEAADCQIQQAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAAwBACAABgCAEAADCEAAAAGEIAAAAMIQAAAIYQAAAAQwgAAIAhBAAA4KkGDTfxvTeEVMAAAAAASUVORK5CYII=";
const bytes=(base64:string)=>Uint8Array.from(atob(base64),c=>c.charCodeAt(0));
const stream=(data:Uint8Array)=>new Response(data).body!;
// ponytail: fallback faces come from a pinned CDN copy; self-host them in R2 and point these at the worker if that ever matters.
const fallbackFonts={cjk:"https://cdn.jsdelivr.net/gh/notofonts/noto-cjk@f8d157532fbfaeda587e826d4cd5b21a49186f7c/Sans/SubsetOTF/SC/NotoSansSC-Regular.otf",kr:"https://cdn.jsdelivr.net/gh/notofonts/noto-cjk@f8d157532fbfaeda587e826d4cd5b21a49186f7c/Sans/SubsetOTF/KR/NotoSansKR-Regular.otf",emoji:"https://cdn.jsdelivr.net/gh/google/fonts@4662aa00aa3cbe69de11428b65ead922c2ab9683/ofl/notoemoji/NotoEmoji%5Bwght%5D.ttf"};
type Face="latin"|"cjk"|"kr"|"emoji";
// The brand face covers Latin, general punctuation and currency (up to the arrows block); everything else needs a fallback.
const face=(char:string):Face=>char.codePointAt(0)!<0x2190?"latin":/\p{Extended_Pictographic}/u.test(char)?"emoji":/\p{Script=Hangul}/u.test(char)?"kr":"cjk";
const advance=(char:string)=>{const f=face(char);return f==="latin"?0.45:f==="emoji"?1.1:1;};
const width=(s:string)=>Array.from(s).reduce((sum,c)=>sum+advance(c),0);
function layout(title:string,column:number,size:number){
  const max=column/size,lines:string[]=[];
  let line="",used=0;
  for(const word of title.split(" ").filter(Boolean)){
    const w=width(word),gap=line?0.3:0;
    if(line && used+gap+w>max){lines.push(line);line=word;used=w;}else{line=line?line+" "+word:word;used+=gap+w;}
  }
  if(line)lines.push(line);
  const kept=lines.slice(0,3);
  if(lines.length>3)kept[2]=kept[2]+"…";
  return kept.map(text=>{
    const runs:{text:string;face:Face;x:number}[]=[];
    for(const char of Array.from(text)){
      const last=runs[runs.length-1];
      if(last && last.face===face(char))last.text+=char;
      else runs.push({text:char,face:face(char),x:last?last.x+width(last.text)*size:0});
    }
    return runs;
  });
}
async function render(env:Env,origin:string,title:string,cover:Uint8Array|null,emoji:boolean){
  const images=env.IMAGES;
  if(!images)return null;
  const font=(f:Face)=>({url:f==="latin"?origin+fontPath:f==="emoji"&&emoji?fallbackFonts.emoji:f==="kr"?fallbackFonts.kr:fallbackFonts.cjk});
  const text=(s:string,f:Face,color:string,size:number)=>images.text(s,{font:font(f),color,size});
  // Images misplaces text drawn before an image overlay, and breaks with two image overlays: draw the cover first, then every text.
  let card=images.input(stream(bytes(base)));
  if(cover)card=card.draw(images.input(stream(cover)).transform({width:460,height:400,fit:"cover",gravity:"center"}),{right:64,top:115});
  // ponytail: the Images API cannot measure text, so advance widths are estimated per script. Swap for measured layout if titles start clipping.
  layout(title,cover?548:1072,60).forEach((runs,i)=>{for(const run of runs)card=card.draw(text(run.text,run.face,"#173e32",60),{left:64+Math.round(run.x),top:196+i*76});});
  card=card.draw(text("Artifact","latin","#205746",34),{left:64,top:60});
  const res=(await card.output({format:"image/png"})).response();
  return res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
}
export const cardKey=(key:string)=>"cards/v3/"+key+".png";
export async function shareCard(env:Env,obj:R2Object,url:URL,name:string){
  const cached=await env.FILES.get(cardKey(obj.key));
  if(cached)return new Uint8Array(await cached.arrayBuffer());
  if(!env.IMAGES)return null;
  const title=await cardTitle(env,obj,name),cover=await cardCover(env,obj,url,name);
  let png:Uint8Array|null=null;
  try{png=await render(env,url.origin,title,cover,true);}catch{}
  if(!png){try{png=await render(env,url.origin,title,cover,false);}catch{}}
  if(png)await env.FILES.put(cardKey(obj.key),png);
  return png;
}
export async function fileCard(env:Env,obj:R2Object,url:URL,name:string):Promise<Card>{
  const title=await cardTitle(env,obj,name);
  return {title,url:url.href,image:new URL("/"+obj.key+"/card.png",url).href,alt:title};
}
