import {randomUUID} from 'node:crypto';
// DeepSeek 官方峰谷（北京时间）：周一至周五 9:00-12:00、14:00-18:00 为高峰，其余为空闲；
// 周末与法定节假日全天按空闲价。空闲价 = 高峰价的一半。
export const defaultPricingWindows={peak:[['09:00','12:00'],['14:00','18:00']],weekendOffPeak:true};
const BEIJING_OFFSET=8*60;
function toMinutes(value){
  const match=/^(\d{1,2}):(\d{2})$/.exec(String(value??'').trim());
  if(!match)return null;
  const hour=Number(match[1]),minute=Number(match[2]);
  return hour<=23&&minute<=59?hour*60+minute:null;
}
export function normalizeWindows(input){
  if(input==null)return {...defaultPricingWindows,peak:defaultPricingWindows.peak.map(w=>[...w])};
  if(!Array.isArray(input)&&typeof input==='object'){
    return {
      peak:normalizeWindows(input.peak).peak,
      weekendOffPeak:input.weekendOffPeak!==false,
    };
  }
  const peak=[];
  for(const row of (Array.isArray(input)?input:[]).slice(0,4)){
    const parts=Array.isArray(row)?row:(row&&typeof row==='object'?[row.start,row.end]:String(row).split(/[-~–—]/));
    const start=toMinutes(parts[0]),end=toMinutes(parts[1]);
    if(start===null||end===null||start===end)continue;
    peak.push([String(parts[0]).trim(),String(parts[1]).trim()]);
  }
  return {peak:peak.length?peak:defaultPricingWindows.peak.map(w=>[...w]),weekendOffPeak:true};
}
export function isPeakTime(at=new Date(),windows=defaultPricingWindows){
  const config=normalizeWindows(windows);
  const local=new Date(at.getTime()+BEIJING_OFFSET*60000);
  const day=local.getUTCDay();
  if(config.weekendOffPeak&&(day===0||day===6))return false;
  const now=local.getUTCHours()*60+local.getUTCMinutes();
  return config.peak.some(([start,end])=>{
    const a=toMinutes(start),b=toMinutes(end);
    if(a===null||b===null)return false;
    // 允许跨午夜的时段，例如 22:00-02:00。
    return b>a?(now>=a&&now<b):(now>=a||now<b);
  });
}
function pickPrice(pricing,windows,at){
  if(!pricing)return null;
  // 旧版单一价：没有峰谷拆分时按同一价计费，不做时段推算。
  if(!pricing.peak&&!pricing.offpeak)return {price:pricing,peak:null};
  const peak=isPeakTime(at,windows);
  const price=peak?pricing.peak:pricing.offpeak;
  return price?{price,peak}:null;
}
export function usageLedger(store){
  store.db.exec(`CREATE TABLE IF NOT EXISTS usage_log(id TEXT PRIMARY KEY, created_at TEXT NOT NULL, character_id TEXT, purpose TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL, cached_tokens INTEGER NOT NULL, estimated INTEGER NOT NULL, success INTEGER NOT NULL, cost REAL);`);
  return {
    record(api,characterId,purpose,value){
      const settings=store.settings();
      const key=api.provider+'|'+api.baseUrl+'|'+api.model;
      const windows=settings.pricingWindows||defaultPricingWindows;
      const picked=pickPrice(settings.pricing?.[key],windows,new Date());
      const u=value.usage||{},input=Number(u.prompt_tokens)||0,output=Number(u.completion_tokens)||0,cached=Math.min(input,Number(u.prompt_cache_hit_tokens??u.prompt_tokens_details?.cached_tokens)||0);
      const price=picked?.price;
      const cost=price&&value.success?((input-cached)*Number(price.input||0)+cached*Number(price.cached||0)+output*Number(price.output||0))/1e6:null;
      store.db.prepare('INSERT INTO usage_log VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(randomUUID(),new Date().toISOString(),characterId||null,purpose,api.provider,api.model,input,output,cached,value.estimated?1:0,value.success?1:0,cost);
    },
    summary(){
      const now=new Date(),start=new Date(now.getFullYear(),now.getMonth(),1).toISOString(),today=new Date(now.getFullYear(),now.getMonth(),now.getDate()).toISOString();
      const rows=store.db.prepare('SELECT * FROM usage_log WHERE created_at>=? ORDER BY created_at DESC').all(start);
      const sum=list=>({calls:list.length,input:list.reduce((n,r)=>n+r.input_tokens,0),output:list.reduce((n,r)=>n+r.output_tokens,0),cached:list.reduce((n,r)=>n+r.cached_tokens,0),cost:list.reduce((n,r)=>n+(r.cost||0),0),unpriced:list.filter(r=>r.cost===null).length,estimated:list.filter(r=>r.estimated).length,failed:list.filter(r=>!r.success).length});
      const settings=store.settings();
      return {
        today:sum(rows.filter(r=>r.created_at>=today)),
        month:sum(rows),
        byPurpose:[...new Set(rows.map(r=>r.purpose))].map(purpose=>({purpose,...sum(rows.filter(r=>r.purpose===purpose))})),
        recent:rows.slice(0,30),
        pricing:settings.pricing||{},
        pricingWindows:normalizeWindows(settings.pricingWindows||defaultPricingWindows),
        peakNow:isPeakTime(now,settings.pricingWindows||defaultPricingWindows),
      };
    },
  };
}
