// Shared by the desktop backend and the Android runtime.
export const hasWebTools = api => api.provider==='deepseek' && api.model==='deepseek-flash';
const WEEKDAYS=['星期日','星期一','星期二','星期三','星期四','星期五','星期六'];
const pad2=n=>String(n).padStart(2,'0');
function offsetLabel(minutes){
  const sign=minutes<0?'-':'+',abs=Math.abs(minutes);
  return `UTC${sign}${pad2(Math.floor(abs/60))}:${pad2(abs%60)}`;
}
// Format a wall-clock reading for a fixed UTC offset, without relying on Intl time zone data.
// Android WebView / the mobile Node runtime may not ship a full IANA database, and a silent
// fallback to UTC used to shift every reply by eight hours.
function formatByOffset(now,minutes){
  const shifted=new Date(now.getTime()+minutes*60000);
  return `${shifted.getUTCFullYear()}/${pad2(shifted.getUTCMonth()+1)}/${pad2(shifted.getUTCDate())} ${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}:${pad2(shifted.getUTCSeconds())} ${WEEKDAYS[shifted.getUTCDay()]} ${offsetLabel(minutes)}`;
}
export function currentEnvironment(timeZone, offset, now=new Date()) {
  const zone=typeof timeZone==='string'&&timeZone.length<=100?timeZone.trim():'';
  const rawOffset=offset==null||offset===''?NaN:Number(offset);
  const offsetMinutes=Number.isFinite(rawOffset)?Math.round(rawOffset):-now.getTimezoneOffset();
  let reading='';
  let resolved=zone;
  if(zone){
    try {
      const format=new Intl.DateTimeFormat('zh-CN',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',weekday:'long',hourCycle:'h23',timeZoneName:'longOffset'});
      const probe=format.format(now);
      if(probe&&probe!=='Invalid Date')reading=probe;
    } catch { reading=''; }
  }
  // Unknown zone name, missing Intl data, or an invalid result: fall back to the numeric offset
  // the client measured, never to UTC.
  if(!reading){
    if(!Number.isFinite(offsetMinutes))return '【当前设备时间】\n暂时无法读取设备时间，请不要猜测现在几点。';
    reading=formatByOffset(now,offsetMinutes);
    resolved=zone?`${zone}（按 ${offsetLabel(offsetMinutes)} 计算）`:offsetLabel(offsetMinutes);
  }
  return `【当前设备时间 · 以此为准】\n${reading}\n时区：${resolved}；UTC 时间：${now.toISOString()}。\n这是这一轮对话此刻的真实时间。提到"现在几点""今天""刚才""今晚"时一律按上面这行回答；不要凭聊天记录、上一轮的时间或自己的印象推算。故事里的虚构时间与设备时间分开理解。`;
}
export function safeWebUrl(value) {
  try {const u=new URL(value);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password?u.href:null;}catch{return null;}
}
export function responseSources(meta={}) {
  const citations=[], consulted=[], seen=new Set();
  for(const a of meta.annotations||[]) {
    const c=a.url_citation,url=safeWebUrl(c?.url);if(a.type!=='url_citation'||!url)continue;
    citations.push({url,title:String(c.title||url).slice(0,500),start:c.start_index,end:c.end_index});seen.add(url);
  }
  for(const step of meta.server_tool_calls||[])for(const call of step.calls||[]) {
    if(call.status!=='completed')continue;
    for(const source of [...(call.sources||[]),...(call.page?[call.page]:[])]) {
      const url=safeWebUrl(source.url);if(!url||seen.has(url))continue;seen.add(url);
      consulted.push({url,title:String(source.title||url).slice(0,500)});
    }
  }
  return {citations,consulted};
}
