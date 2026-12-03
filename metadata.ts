export const esc = (s: string) => s.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]!);
export const cardPath="/assets/artifact-card-v1.png";
export interface Card {title:string; description:string; url:string; image?:string; alt?:string}

export function publicHead(c:Card) {
  const image=c.image ?? new URL(cardPath,c.url).href,alt=c.alt ?? "Artifact — The Working Archive";
  const entries={"og:site_name":"Artifact","og:type":"website","og:title":c.title,"og:description":c.description,"og:url":c.url,"og:image":image,"og:image:alt":alt,
    ...(!c.image ? {"og:image:type":"image/png","og:image:width":"1200","og:image:height":"630"} : {}),
    "twitter:card":"summary_large_image","twitter:title":c.title,"twitter:description":c.description,"twitter:image":image,"twitter:image:alt":alt};
  return '<link rel="canonical" href="'+esc(c.url)+'"><meta name="description" content="'+esc(c.description)+'">'+Object.entries(entries).map(([key,value])=>'<meta '+(key.startsWith("og:")?"property":"name")+'="'+key+'" content="'+esc(value)+'">').join("");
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
async function htmlFields(body:BodyInit){
  const fields:Record<string,string>={};
  const parser=new HTMLRewriter().on("meta",{element(el){
    const key=(el.getAttribute("property") ?? el.getAttribute("name") ?? "").toLowerCase();
    if(["og:title","og:description","description","og:image","og:image:alt"].includes(key) && !fields[key])fields[key]=decode(el.getAttribute("content") ?? "").slice(0,1024);
  }});
  for(const tag of ["title","h1","p"]){
    let capture=false;
    parser.on(tag,{element(el){capture=!fields[tag];el.onEndTag(()=>{capture=false;});},text(t){if(capture && (fields[tag]?.length ?? 0)<1024)fields[tag]=((fields[tag] ?? "")+t.text).slice(0,1024);}});
  }
  await parser.transform(new Response(body)).arrayBuffer();
  for(const tag of ["title","h1","p"])fields[tag]=decode(fields[tag] ?? "");
  return fields;
}

const publicImage=/^\/public\/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\/preview$/;
export async function fileCard(env:Env,obj:R2Object,url:URL,name:string,type?:string):Promise<Card>{
  const title=clean(name.replace(/\.[\w]{1,10}$/,"").replace(/[-_]+/g," "),120) || "Untitled artifact";
  const card:Card={title,description:"View "+title+" in the public Artifact library.",url:url.href};
  if(type && ["image/png","image/jpeg","image/webp","image/gif"].includes(type)){
    card.image=new URL("/"+obj.key+"/preview",url).href;card.alt=title;
  }else if(type==="text/html" && typeof HTMLRewriter!=="undefined" && obj.size>0){
    // The wrapper reads only the opening 64 KiB. Never execute the document or fetch remote metadata.
    const source=await env.FILES.get(obj.key,{range:{offset:0,length:Math.min(obj.size,65536)}});
    if(!source)return card;
    let f:Record<string,string>;
    try{f=await htmlFields(source.body);}catch{return card;}
    card.title=clean(f["og:title"] || (f.title && !/^artifact$/i.test(f.title.trim()) ? f.title : f.h1) || title,120) || title;
    card.description=clean(f["og:description"] || f.description || f.p || "",240) || "View "+card.title+" in the public Artifact library.";
    if(f["og:image"]){
      let cover:URL;
      try{cover=new URL(f["og:image"],url);}catch{return card;}
      if(cover.origin===url.origin && !cover.username && !cover.password && !cover.search && !cover.hash && publicImage.test(cover.pathname)){
        const photo=await env.FILES.head(cover.pathname.slice(1,-8));
        if(photo && /\.(png|jpe?g|webp|gif)$/i.test(photo.customMetadata?.name ?? "")){card.image=cover.href;card.alt=clean(f["og:image:alt"] || card.title,180);}
      }
    }
  }
  return card;
}
