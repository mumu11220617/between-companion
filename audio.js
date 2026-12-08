const fail=message=>new Error(message);
export function requireSpeech(api) {
  if(api.provider!=='deepseek'||!api.apiKey||new URL(api.baseUrl).origin!=='https://api.deepseek.com')throw fail('语音功能需要先连接 DeepSeek 官方 API。');
}
export function speechChunks(text) {
  // At most 9,000 billing characters and under 64 KiB, including all-CJK text.
  const points=Array.from(text),chunks=[];for(let i=0;i<points.length;i+=4500)chunks.push(points.slice(i,i+4500).join(''));return chunks;
}
export async function speechRequest(api,kind,body,signal) {
  requireSpeech(api);
  const response=await fetch(`https://api.deepseek.com/v1/tools/${kind}`,{method:'POST',redirect:'error',headers:{Authorization:`Bearer ${api.apiKey}`,...(kind==='tts'?{'Content-Type':'application/json'}:{})},body,signal:AbortSignal.any([signal||new AbortController().signal,AbortSignal.timeout(180000)])});
  if(!response.ok){await response.body?.cancel();throw fail(`语音服务返回 ${response.status}，请检查密钥、余额或音频格式后重试。`);}
  return response;
}
export async function transcribe(api,bytes,signal) {
  if(bytes.length<44 || bytes.length>8*1024*1024 || bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WAVE')throw fail('请使用不超过 120 秒、8 MB 的 PCM WAV 录音。');
  const form=new FormData();form.append('file',new Blob([bytes],{type:'audio/wav'}),'speech.wav');
  const response=await speechRequest(api,'asr',form,signal),data=await response.json();
  if(typeof data.text!=='string'||!data.text.trim()||data.text.length>12000)throw fail('没有识别到有效文字，请重试。');
  return {text:data.text};
}
export function minimaxReady(tts){
  return Boolean(tts&&tts.url&&tts.key&&tts.voiceId);
}
// MiniMax 开放平台 TTS：{data:{audio:"<hex>"}}。地址由用户填写（含 GroupId 等查询参数）。
async function synthesizeMinimax(tts,text,index,signal){
  const chunks=speechChunks(text);
  if(!Number.isInteger(index)||index<0||index>=chunks.length||!chunks[index].trim())throw fail('没有可朗读的内容。');
  let endpoint;
  try{const parsed=new URL(tts.url);if(!['https:','http:'].includes(parsed.protocol))throw new Error();endpoint=parsed.toString();}
  catch{throw fail('MiniMax 语音地址无效，请填写完整地址。');}
  const speed=Number(tts.speed),pitch=Number(tts.pitch);
  const body={
    model:tts.model||'speech-01-turbo',
    text:chunks[index],
    stream:false,
    voice_setting:{voice_id:tts.voiceId,speed:Number.isFinite(speed)?speed:1,vol:1,pitch:Number.isFinite(pitch)?pitch:0},
    audio_setting:{sample_rate:32000,bitrate:128000,format:'mp3'},
  };
  const response=await fetch(endpoint,{method:'POST',redirect:'error',headers:{Authorization:`Bearer ${tts.key}`,'Content-Type':'application/json'},
    body:JSON.stringify(body),signal:AbortSignal.any([signal||new AbortController().signal,AbortSignal.timeout(120000)])});
  if(!response.ok){await response.body?.cancel();throw fail(`MiniMax 语音返回 ${response.status}，请检查地址、密钥或音色 ID。`);}
  let data;
  try{data=await response.json();}catch{throw fail('MiniMax 返回的不是 JSON，请检查地址是否正确。');}
  const status=data?.base_resp?.status_code;
  if(status&&status!==0)throw fail(`MiniMax 语音失败：${data?.base_resp?.status_msg||status}`);
  const hex=data?.data?.audio;
  if(typeof hex!=='string'||!hex.trim())throw fail('MiniMax 没有返回音频，请检查音色 ID 与账户额度。');
  const bytes=Buffer.from(hex.trim(),'hex');
  if(bytes.length<64)throw fail('MiniMax 返回的音频为空。');
  return {bytes,total:chunks.length,mime:'audio/mpeg'};
}
export async function synthesize(api,text,index,signal) {
  if(minimaxReady(api.tts))return synthesizeMinimax(api.tts,text,index,signal);
  const chunks=speechChunks(text);
  if(!Number.isInteger(index)||index<0||index>=chunks.length||!chunks[index].trim())throw fail('没有可朗读的内容。');
  const response=await speechRequest(api,'tts',JSON.stringify({text:chunks[index],voice_id:api.voice||'stella',format:'wav',filter_markdown:true}),signal);
  const pieces=[];let size=0;
  for await(const piece of response.body){size+=piece.length;if(size>64*1024*1024)throw fail('语音响应过大，请重试较短的回复。');pieces.push(Buffer.from(piece));}
  const bytes=Buffer.concat(pieces);if(bytes.length<44||bytes.toString('ascii',0,4)!=='RIFF')throw fail('语音服务没有返回有效音频。');
  return {bytes,total:chunks.length,mime:'audio/wav'};
}
