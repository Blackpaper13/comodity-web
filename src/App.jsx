import { useState, useEffect, useRef, useCallback } from "react";
import { Area, Line, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine, ComposedChart } from "recharts";

// ─── Config ───────────────────────────────────────────────────────────────────
// Twelve Data symbols — data akurat sesuai TradingView / Investing.com
// Daftar symbol: https://twelvedata.com/commodities
const COMMODITIES = {
  XAU:         { name:"Emas",     en:"Gold",        symbol:"XAU/USD",  color:"#F59E0B", tdSymbol:"XAU/USD",  unit:"troy oz", base:2350 },
  XAG:         { name:"Perak",    en:"Silver",      symbol:"XAG/USD",  color:"#94A3B8", tdSymbol:"XAG/USD",  unit:"troy oz", base:29   },
  WTI:         { name:"Minyak",   en:"Crude Oil",   symbol:"WTI/USD",  color:"#818CF8", tdSymbol:"WTI/USD",  unit:"barrel",  base:78   },
  COPPER:      { name:"Tembaga",  en:"Copper",      symbol:"XCU/USD",  color:"#FB923C", tdSymbol:"XCU/USD",  unit:"lb",      base:4.2  },
  NATURAL_GAS: { name:"Gas Alam", en:"Natural Gas", symbol:"XNGAS/USD",color:"#34D399", tdSymbol:"XNGAS/USD",unit:"MMBtu",   base:2.5  },
};

// ─── Twelve Data API ─────────────────────────────────────────────────────────
// Free tier: 800 credits/hari, 8 req/menit
// Daftar simbol komoditas: https://twelvedata.com/commodities
// Endpoint: GET https://api.twelvedata.com/time_series
//   ?symbol=XAU/USD&interval=1day&outputsize=120&apikey=YOUR_KEY
// Response: { status:"ok", values:[{ datetime, open, high, low, close, volume }] }
const TD_BASE = "https://api.twelvedata.com";

const TIMEFRAMES = [
  { key:"1D",  label:"Harian",   days:1,   chartDays:30,  term:"short" },
  { key:"7D",  label:"7 Hari",   days:7,   chartDays:60,  term:"short" },
  { key:"1M",  label:"Bulanan",  days:30,  chartDays:120, term:"long"  },
];

const AUTO_REFRESH_SEC = 60;

// ─── Technical Calculations ───────────────────────────────────────────────────
function calcSMA(arr, p) {
  return arr.map((_,i) => i<p-1 ? null : arr.slice(i-p+1,i+1).reduce((a,b)=>a+b,0)/p);
}
function calcEMA(arr, p) {
  const k=2/(p+1); let ema=arr[0];
  return arr.map((v,i)=>{ if(i===0) return ema; ema=v*k+ema*(1-k); return ema; });
}
function calcRSI(closes, p=14) {
  if(closes.length<p+1) return closes.map(()=>null);
  const ch=closes.slice(1).map((v,i)=>v-closes[i]);
  let ag=ch.slice(0,p).filter(c=>c>0).reduce((a,b)=>a+b,0)/p;
  let al=Math.abs(ch.slice(0,p).filter(c=>c<0).reduce((a,b)=>a+b,0))/p;
  const res=Array(p).fill(null);
  res.push(+(100-100/(1+ag/(al||1e-9))).toFixed(2));
  for(let i=p;i<ch.length;i++){
    ag=(ag*(p-1)+(ch[i]>0?ch[i]:0))/p;
    al=(al*(p-1)+(ch[i]<0?Math.abs(ch[i]):0))/p;
    res.push(+(100-100/(1+ag/(al||1e-9))).toFixed(2));
  }
  return res;
}
function calcMACD(closes) {
  if(closes.length<35) return { macd:closes.map(()=>null), sig:closes.map(()=>null), hist:closes.map(()=>null) };
  const e12=calcEMA(closes,12), e26=calcEMA(closes,26);
  const macd=e12.map((v,i)=>+(v-e26[i]).toFixed(4));
  const sig9=calcEMA(macd.slice(25),9);
  const sig=Array(25).fill(null).concat(sig9);
  return { macd, sig, hist:macd.map((v,i)=>sig[i]!==null?+(v-sig[i]).toFixed(4):null) };
}
function calcBB(closes, p=20) {
  return closes.map((_,i)=>{
    if(i<p-1) return { upper:null, lower:null, mid:null };
    const sl=closes.slice(i-p+1,i+1), mid=sl.reduce((a,b)=>a+b,0)/p;
    const std=Math.sqrt(sl.reduce((a,b)=>a+(b-mid)**2,0)/p);
    return { upper:+(mid+2*std).toFixed(4), lower:+(mid-2*std).toFixed(4), mid:+mid.toFixed(4) };
  });
}
function calcStochastic(highs, lows, closes, kP=14, dP=3) {
  const k=closes.map((_,i)=>{
    if(i<kP-1) return null;
    const slH=highs.slice(i-kP+1,i+1), slL=lows.slice(i-kP+1,i+1);
    const hh=Math.max(...slH), ll=Math.min(...slL);
    if(hh===ll) return 50;
    return +((closes[i]-ll)/(hh-ll)*100).toFixed(2);
  });
  const kFilled=k.map(v=>v??50);
  const d=kFilled.map((_,i)=>i<dP-1?null:+(kFilled.slice(i-dP+1,i+1).reduce((a,b)=>a+b,0)/dP).toFixed(2));
  return { k, d };
}
function calcADX(highs, lows, closes, p=14) {
  const n=closes.length;
  if(n<p+2) return { adx:closes.map(()=>null), pdi:closes.map(()=>null), ndi:closes.map(()=>null) };
  const tr=[0], pdm=[0], ndm=[0];
  for(let i=1;i<n;i++){
    const h=highs[i],l=lows[i],ph=highs[i-1],pl=lows[i-1],pc=closes[i-1];
    tr.push(Math.max(h-l,Math.abs(h-pc),Math.abs(l-pc)));
    pdm.push(h-ph>pl-l&&h-ph>0?h-ph:0);
    ndm.push(pl-l>h-ph&&pl-l>0?pl-l:0);
  }
  function wilder(arr,p){ let s=arr.slice(0,p).reduce((a,b)=>a+b,0); const r=[...Array(p-1).fill(null),s]; for(let i=p;i<arr.length;i++){ s=s-s/p+arr[i]; r.push(s); } return r; }
  const str=wilder(tr,p), spdm=wilder(pdm,p), sndm=wilder(ndm,p);
  const pdi=str.map((t,i)=>t&&spdm[i]!=null?+(spdm[i]/t*100).toFixed(2):null);
  const ndi=str.map((t,i)=>t&&sndm[i]!=null?+(sndm[i]/t*100).toFixed(2):null);
  const dx=pdi.map((p,i)=>p!=null&&ndi[i]!=null?+(Math.abs(p-ndi[i])/(p+ndi[i]||1)*100).toFixed(2):null);
  const dxStart=dx.findIndex(v=>v!=null);
  if(dxStart<0||dxStart+p>n) return { adx:closes.map(()=>null), pdi, ndi };
  let adxSmooth=dx.slice(dxStart,dxStart+p).reduce((a,b)=>a+(b||0),0)/p;
  const adx=dx.map((_,i)=>{
    if(i<dxStart+p-1) return null;
    if(i===dxStart+p-1) return +adxSmooth.toFixed(2);
    adxSmooth=(adxSmooth*(p-1)+(dx[i]||0))/p;
    return +adxSmooth.toFixed(2);
  });
  return { adx, pdi, ndi };
}
function calcCCI(highs, lows, closes, p=20) {
  return closes.map((_,i)=>{
    if(i<p-1) return null;
    const slH=highs.slice(i-p+1,i+1), slL=lows.slice(i-p+1,i+1), slC=closes.slice(i-p+1,i+1);
    const tp=slH.map((h,j)=>(h+slL[j]+slC[j])/3);
    const mean=tp.reduce((a,b)=>a+b,0)/p;
    const md=tp.reduce((a,b)=>a+Math.abs(b-mean),0)/p;
    return md===0?0:+((tp[tp.length-1]-mean)/(0.015*md)).toFixed(2);
  });
}

// ─── Market Regime Detection ──────────────────────────────────────────────────
function detectRegime(adxVal) {
  if(adxVal==null)  return { regime:"unknown",   label:"❓ UNKNOWN",      clr:"#475569", desc:"Data ADX belum tersedia",                               indicators:"Semua indikator" };
  if(adxVal>=25)    return { regime:"trending",   label:"⚡ TRENDING",     clr:"#10B981", desc:`ADX ${adxVal.toFixed(1)} — pasar sedang tren kuat`,     indicators:"EMA Crossover + MACD + ADX (+DI/-DI)" };
  if(adxVal>=18)    return { regime:"weaktrend",  label:"〰 LEMAH",        clr:"#F59E0B", desc:`ADX ${adxVal.toFixed(1)} — tren lemah, hati-hati`,      indicators:"Konfirmasi ganda: semua indikator" };
  return              { regime:"sideways",  label:"↔ SIDEWAYS",    clr:"#818CF8", desc:`ADX ${adxVal.toFixed(1)} — pasar ranging/konsolidasi`, indicators:"RSI + Stochastic + BB + CCI" };
}

// ─── Composite Signal ─────────────────────────────────────────────────────────
function calcSignal(rsi, macdHist, price, ema20, ema50, stochK, stochD, adxVal, pdi, ndi, cciVal, newsSentiment, regime) {
  let score=0; const reasons=[];
  const isTrending = regime?.regime==="trending";
  const isSideways = regime?.regime==="sideways";
  if(rsi!=null){
    const w=isSideways?1.5:1;
    if(rsi<30)      { score+=Math.round(3*w); reasons.push(`RSI oversold ${rsi.toFixed(1)} → potensi naik`); }
    else if(rsi<45) { score+=1;               reasons.push(`RSI bullish (${rsi.toFixed(1)})`); }
    else if(rsi>70) { score-=Math.round(3*w); reasons.push(`RSI overbought ${rsi.toFixed(1)} → potensi turun`); }
    else if(rsi>55) { score-=1;               reasons.push(`RSI bearish (${rsi.toFixed(1)})`); }
    else            {                          reasons.push(`RSI netral (${rsi.toFixed(1)})`); }
  }
  if(stochK!=null&&stochD!=null){
    const w=isSideways?1.5:1;
    if(stochK<20&&stochK>stochD)   { score+=Math.round(2*w); reasons.push(`Stoch oversold + bullish crossover K:${stochK.toFixed(1)}`); }
    else if(stochK<20)             { score+=Math.round(1.5*w); reasons.push(`Stoch oversold K:${stochK.toFixed(1)}`); }
    else if(stochK>80&&stochK<stochD){ score-=Math.round(2*w); reasons.push(`Stoch overbought + bearish crossover K:${stochK.toFixed(1)}`); }
    else if(stochK>80)             { score-=Math.round(1.5*w); reasons.push(`Stoch overbought K:${stochK.toFixed(1)}`); }
    else if(stochK>stochD)         { score+=1;                  reasons.push(`Stoch crossover bullish (K>D)`); }
    else                           { score-=1;                  reasons.push(`Stoch crossover bearish (K<D)`); }
  }
  if(cciVal!=null){
    const w=isSideways?1.5:1;
    if(cciVal<-100)  { score+=Math.round(2*w); reasons.push(`CCI oversold (${cciVal.toFixed(0)}) → potensi naik`); }
    else if(cciVal>100){ score-=Math.round(2*w); reasons.push(`CCI overbought (${cciVal.toFixed(0)}) → potensi turun`); }
    else if(cciVal>0)  { score+=1;               reasons.push(`CCI positif (${cciVal.toFixed(0)})`); }
    else               { score-=1;               reasons.push(`CCI negatif (${cciVal.toFixed(0)})`); }
  }
  if(macdHist!=null){
    const w=isTrending?1.5:1;
    if(macdHist>0){ score+=Math.round(2*w); reasons.push("MACD histogram positif → momentum naik"); }
    else          { score-=Math.round(2*w); reasons.push("MACD histogram negatif → momentum turun"); }
  }
  if(ema20&&ema50){
    const w=isTrending?1.5:1;
    if(price>ema20&&ema20>ema50)       { score+=Math.round(2*w); reasons.push("Golden cross EMA20>EMA50, harga di atas keduanya"); }
    else if(price<ema20&&ema20<ema50)  { score-=Math.round(2*w); reasons.push("Death cross EMA20<EMA50, harga di bawah keduanya"); }
    else if(price>ema20)               { score+=1;               reasons.push("Harga di atas EMA20"); }
    else                               { score-=1;               reasons.push("Harga di bawah EMA20"); }
  }
  if(adxVal!=null&&pdi!=null&&ndi!=null){
    if(adxVal>=25){
      if(pdi>ndi){ score+=2; reasons.push(`ADX ${adxVal.toFixed(1)}: +DI>${ndi.toFixed(1)} tren naik terkonfirmasi`); }
      else       { score-=2; reasons.push(`ADX ${adxVal.toFixed(1)}: -DI>${pdi.toFixed(1)} tren turun terkonfirmasi`); }
    } else {
      reasons.push(`ADX ${adxVal.toFixed(1)}: tren lemah, sinyal EMA kurang valid`);
    }
  }
  if(newsSentiment==="bullish")  { score+=2; reasons.push("Sentimen berita bullish"); }
  else if(newsSentiment==="bearish"){ score-=2; reasons.push("Sentimen berita bearish"); }
  score=Math.max(-12,Math.min(12,score));
  let label,clr,bg;
  if(score>=7)       { label="STRONG BUY";  clr="#10B981"; bg="rgba(16,185,129,0.15)"; }
  else if(score>=3)  { label="BUY";         clr="#34D399"; bg="rgba(52,211,153,0.12)"; }
  else if(score<=-7) { label="STRONG SELL"; clr="#EF4444"; bg="rgba(239,68,68,0.15)"; }
  else if(score<=-3) { label="SELL";        clr="#F87171"; bg="rgba(248,113,113,0.12)"; }
  else               { label="NEUTRAL";     clr="#F59E0B"; bg="rgba(245,158,11,0.12)"; }
  return { label, clr, bg, score, reasons };
}

// ─── Timeframe-Aware Analysis Generator ─────────────────────────────────────
function generateTimeframeAnalysis(closes, highs, lows, rsiArr, histArr, ema20, ema50, bbArr, adxVal, pdi, ndi, cciVal, stochK, stochD, signal, regime, tfKey) {
  const n=closes.length; if(n<20) return null;
  const last=closes[n-1], prev=closes[n-2];
  const changePct=((last-prev)/prev)*100;

  // Momentum windows berdasarkan timeframe
  const momWindows = tfKey==="1D" ? [1,5] : tfKey==="7D" ? [7,14] : [30,90];
  const w0=closes[Math.max(0,n-momWindows[0]-1)], mom0=((last-w0)/w0)*100;
  const w1=closes[Math.max(0,n-momWindows[1]-1)], mom1=((last-w1)/w1)*100;

  const sl20=closes.slice(n-20), mean20=sl20.reduce((a,b)=>a+b,0)/20;
  const vol=Math.sqrt(sl20.reduce((a,b)=>a+(b-mean20)**2,0)/20)/mean20*100;
  const bb=bbArr[n-1];
  const bbPct=bb?.upper&&bb?.lower?((last-bb.lower)/(bb.upper-bb.lower)*100):null;

  const momLabel0 = tfKey==="1D"?"1 Hari":tfKey==="7D"?"7 Hari":"30 Hari";
  const momLabel1 = tfKey==="1D"?"5 Hari":tfKey==="7D"?"14 Hari":"90 Hari";

  let narrative=`Harga ${changePct>=0?"naik":"turun"} ${Math.abs(changePct).toFixed(2)}% dari sesi sebelumnya. `;
  if(ema20[n-1]&&ema50[n-1]){
    if(last>ema20[n-1]&&ema20[n-1]>ema50[n-1]) narrative+="Struktur tren bullish — golden cross EMA20/50 aktif. ";
    else if(last<ema20[n-1]&&ema20[n-1]<ema50[n-1]) narrative+="Struktur tren bearish — death cross EMA20/50 aktif. ";
    else narrative+="Tren EMA belum terkonfirmasi kuat. ";
  }
  if(adxVal!=null){
    if(adxVal>=25) narrative+=`Pasar trending kuat (ADX ${adxVal.toFixed(1)}), indikator tren lebih diandalkan. `;
    else narrative+=`Pasar lemah/sideways (ADX ${adxVal.toFixed(1)}), gunakan osilator (RSI/Stoch/CCI). `;
  }
  if(bbPct!=null){
    if(bbPct>85)     narrative+=`Harga mendekati upper BB (${bbPct.toFixed(0)}%) — waspadai reversal turun. `;
    else if(bbPct<15) narrative+=`Harga mendekati lower BB (${bbPct.toFixed(0)}%) — waspadai reversal naik. `;
  }
  if(cciVal!=null){
    if(cciVal>100)      narrative+=`CCI overbought (${cciVal.toFixed(0)}) mengonfirmasi tekanan jual. `;
    else if(cciVal<-100) narrative+=`CCI oversold (${cciVal.toFixed(0)}) mengonfirmasi potensi naik. `;
  }
  if(mom0>2)       narrative+=`Momentum ${momLabel0} positif (+${mom0.toFixed(1)}%), minat beli meningkat.`;
  else if(mom0<-2) narrative+=`Momentum ${momLabel0} negatif (${mom0.toFixed(1)}%), tekanan jual dominan.`;
  else             narrative+=`Momentum ${momLabel0} netral (${mom0>0?"+":""}${mom0.toFixed(1)}%), konsolidasi.`;

  // Kesimpulan jangka pendek
  let shortConclusion="", shortClr="#F59E0B";
  if(signal){
    const s=signal.score;
    if(s>=7)       { shortConclusion=`🟢 Teknikal sangat bullish (skor +${s}/12). Entry buy di pullback ke EMA20. Stop loss di bawah EMA50. Target BB Upper.`; shortClr="#10B981"; }
    else if(s>=3)  { shortConclusion=`🟡 Bias bullish (skor +${s}/12). Tunggu konfirmasi RSI >50 atau Stoch crossover sebelum entry.`; shortClr="#34D399"; }
    else if(s<=-7) { shortConclusion=`🔴 Tekanan jual dominan (skor ${s}/12). Hindari buy. Tunggu RSI <30 + Stoch oversold + CCI <-100 sebelum entry.`; shortClr="#EF4444"; }
    else if(s<=-3) { shortConclusion=`🟠 Bias bearish (skor ${s}/12). Waspadai penurunan lanjutan. Pantau support EMA50.`; shortClr="#F87171"; }
    else           { shortConclusion=`⚪ Pasar konsolidasi (skor ${s}/12). Tunggu breakout Bollinger Band dengan volume atau ADX >25 untuk konfirmasi arah.`; shortClr="#F59E0B"; }
  }

  // Kesimpulan jangka panjang (berdasarkan momentum lebih panjang)
  let longConclusion="", longClr="#F59E0B";
  const trend = mom1;
  if(ema20[n-1]&&ema50[n-1]){
    if(last>ema20[n-1]&&ema20[n-1]>ema50[n-1]&&trend>0){
      longConclusion=`📈 Tren jangka panjang bullish. Momentum ${momLabel1} positif (+${trend.toFixed(1)}%). Struktur golden cross solid — hold atau akumulasi di koreksi.`; longClr="#10B981";
    } else if(last<ema20[n-1]&&ema20[n-1]<ema50[n-1]&&trend<0){
      longConclusion=`📉 Tren jangka panjang bearish. Momentum ${momLabel1} negatif (${trend.toFixed(1)}%). Death cross aktif — hindari akumulasi, tunggu reversal konfirmasi.`; longClr="#EF4444";
    } else if(trend>3){
      longConclusion=`🟡 Momentum ${momLabel1} positif (+${trend.toFixed(1)}%) namun EMA belum golden cross. Tren pemulihan terbentuk — pantau EMA20 menembus EMA50 sebagai sinyal masuk.`; longClr="#F59E0B";
    } else if(trend<-3){
      longConclusion=`🟠 Momentum ${momLabel1} negatif (${trend.toFixed(1)}%) dengan EMA masih mixed. Bias turun jangka menengah — tunggu stabilisasi di support kuat.`; longClr="#FB923C";
    } else {
      longConclusion=`⚪ Tren jangka panjang netral. Momentum ${momLabel1} (${trend>=0?"+":""}${trend.toFixed(1)}%) menunjukkan akumulasi. Harga berpotensi breakout dari konsolidasi — pantau volume.`; longClr="#94A3B8";
    }
  } else {
    longConclusion=`⚪ Data belum cukup untuk analisis jangka panjang. Pantau EMA20 vs EMA50 sebagai acuan tren utama.`; longClr="#475569";
  }

  return {
    stats:[
      { l:`Mom. ${momLabel0}`,    v:`${mom0>=0?"+":""}${mom0.toFixed(2)}%`,  c:mom0>=0?"#10B981":"#EF4444" },
      { l:`Mom. ${momLabel1}`,    v:`${mom1>=0?"+":""}${mom1.toFixed(2)}%`,  c:mom1>=0?"#10B981":"#EF4444" },
      { l:"Volatilitas 20H",      v:`${vol.toFixed(2)}%`,                    c:vol>3?"#EF4444":vol>1.5?"#F59E0B":"#10B981" },
      { l:"BB Position",          v:bbPct!=null?`${bbPct.toFixed(0)}%`:"—",  c:bbPct>80?"#EF4444":bbPct<20?"#10B981":"#94A3B8" },
    ],
    narrative,
    shortConclusion, shortClr,
    longConclusion, longClr,
  };
}

// ─── Risk Management Calculator ───────────────────────────────────────────────
function calcRiskReward(price, bbArr, adxArr, closes) {
  const n=closes.length; if(n<20) return null;
  const bb=bbArr[n-1];
  const atr20=closes.slice(n-20).map((_,i,a)=>i===0?0:Math.abs(a[i]-a[i-1])).reduce((a,b)=>a+b,0)/20;
  const stopLoss = +(price - atr20 * 1.5).toFixed(4);
  const target1  = +(price + atr20 * 1.5).toFixed(4);
  const target2  = +(price + atr20 * 3.0).toFixed(4);
  const rrRatio  = 1.5;
  const bbTarget = bb?.upper;
  const bbStop   = bb?.lower;
  return { atr:+atr20.toFixed(4), stopLoss, target1, target2, rrRatio, bbTarget, bbStop };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function mockData(base, days=120) {
  let h=base, l=base, c=base; const now=new Date(); const out=[];
  for(let i=days;i>=0;i--){
    const d=new Date(now); d.setDate(d.getDate()-i);
    const chg=(Math.random()-0.48)*c*0.013;
    c+=chg; c=Math.max(c*0.7,c);
    h=c*(1+Math.random()*0.008); l=c*(1-Math.random()*0.008);
    out.push({ date:d.toISOString().slice(0,10), close:+c.toFixed(4), high:+h.toFixed(4), low:+l.toFixed(4) });
  }
  return out;
}
const fmt=(v,d=2)=>v==null?"—":Number(v).toLocaleString("id-ID",{minimumFractionDigits:d,maximumFractionDigits:d});
const fmtDate=s=>{ if(!s)return""; const[,m,d]=s.split("-"); return `${d}/${m}`; };

// ─── Sub-components ───────────────────────────────────────────────────────────
function RSIGauge({ value }) {
  const r=50,cx=68,cy=68,toRad=d=>d*Math.PI/180;
  const angle=210-((value??50)/100)*240;
  const nx=cx+r*Math.cos(toRad(angle)), ny=cy-r*Math.sin(toRad(angle));
  function arc(s,e,rad){ const laf=Math.abs(e-s)>180?1:0; return `M ${cx+rad*Math.cos(toRad(s))} ${cy-rad*Math.sin(toRad(s))} A ${rad} ${rad} 0 ${laf} 1 ${cx+rad*Math.cos(toRad(e))} ${cy-rad*Math.sin(toRad(e))}`; }
  return (
    <svg width={136} height={90} style={{display:"block",margin:"0 auto"}}>
      {[["#EF4444",210,170],["#F59E0B",170,80],["#10B981",80,-30]].map(([c,s,e])=>
        <path key={s} d={arc(s,e,r)} fill="none" stroke={c} strokeWidth={9} strokeLinecap="round" opacity={0.22}/>)}
      {value!=null&&<>
        <path d={arc(210,angle,r)} fill="none" stroke={value>70?"#EF4444":value<30?"#10B981":"#F59E0B"} strokeWidth={9} strokeLinecap="round" opacity={0.9}/>
        <line x1={cx} y1={cy} x2={nx} y2={ny} stroke="#fff" strokeWidth={2} strokeLinecap="round"/>
        <circle cx={cx} cy={cy} r={4} fill="#fff"/>
      </>}
      <text x={cx} y={cy+22} textAnchor="middle" fill="#fff" fontSize={17} fontFamily="monospace" fontWeight={700}>{value!=null?value.toFixed(1):"—"}</text>
    </svg>
  );
}

function ADXBar({ adx, pdi, ndi }) {
  const maxVal=Math.max(adx??0,pdi??0,ndi??0,60);
  const BarItem=({val,clr,label})=>(
    <div style={{marginBottom:7}}>
      <div style={{display:"flex",justifyContent:"space-between",marginBottom:3,fontSize:10}}>
        <span style={{color:"#475569"}}>{label}</span>
        <span style={{color:clr,fontFamily:"monospace",fontWeight:700}}>{val!=null?val.toFixed(1):"—"}</span>
      </div>
      <div style={{height:5,background:"#0f1520",borderRadius:3,overflow:"hidden"}}>
        <div style={{width:`${Math.min(100,(val??0)/maxVal*100)}%`,height:"100%",background:clr,borderRadius:3,transition:"width .4s"}}/>
      </div>
    </div>
  );
  return (<div>
    <BarItem val={adx} clr={adx>=25?"#10B981":adx>=18?"#F59E0B":"#818CF8"} label="ADX (kekuatan tren)"/>
    <BarItem val={pdi} clr="#10B981" label="+DI (tekanan beli)"/>
    <BarItem val={ndi} clr="#EF4444" label="-DI (tekanan jual)"/>
  </div>);
}

function OscGauge({ value, min=-200, max=200, label }) {
  const pct=Math.max(0,Math.min(1,(value-min)/(max-min)));
  return (
    <div style={{marginBottom:8}}>
      <div style={{display:"flex",justifyContent:"space-between",marginBottom:4,fontSize:10}}>
        <span style={{color:"#475569"}}>{label}</span>
        <span style={{fontFamily:"monospace",fontWeight:700,color:value>max*0.5?"#EF4444":value<min*0.5?"#10B981":"#F59E0B"}}>{value!=null?value.toFixed(1):"—"}</span>
      </div>
      <div style={{position:"relative",height:6,background:"#0f1520",borderRadius:3,overflow:"hidden"}}>
        <div style={{position:"absolute",left:`${pct*100}%`,top:0,width:3,height:"100%",background:"#fff",borderRadius:2,transform:"translateX(-50%)",transition:"left .4s"}}/>
        <div style={{position:"absolute",left:"50%",top:0,width:1,height:"100%",background:"#1e2d44"}}/>
      </div>
      <div style={{display:"flex",justifyContent:"space-between",fontSize:9,color:"#334155",marginTop:2}}>
        <span>{min}</span><span>0</span><span>{max}</span>
      </div>
    </div>
  );
}

function CountdownRing({ seconds, total }) {
  const pct=seconds/total, circ=2*Math.PI*11, offset=circ*(1-pct);
  const clr=pct>0.5?"#10B981":pct>0.2?"#F59E0B":"#EF4444";
  return (<svg width={28} height={28} viewBox="0 0 26 26" style={{transform:"rotate(-90deg)"}}>
    <circle cx={13} cy={13} r={11} fill="none" stroke="#1a2035" strokeWidth={2}/>
    <circle cx={13} cy={13} r={11} fill="none" stroke={clr} strokeWidth={2} strokeLinecap="round"
      strokeDasharray={circ} strokeDashoffset={offset} style={{transition:"stroke-dashoffset 1s linear,stroke .5s"}}/>
  </svg>);
}

const PriceTip=({active,payload})=>{
  if(!active||!payload?.length) return null;
  return (<div style={{background:"#0a0e18",border:"1px solid #1a2035",borderRadius:8,padding:"8px 12px",fontSize:11}}>
    <div style={{color:"#475569",marginBottom:4}}>{payload[0]?.payload?.date}</div>
    {payload.map(p=><div key={p.dataKey} style={{color:p.color,fontFamily:"monospace"}}>{p.name}: {fmt(p.value,4)}</div>)}
  </div>);
};

// ─── Main Dashboard ───────────────────────────────────────────────────────────
export default function CommodityDashboard() {
  const [selected,setSelected]=useState("XAU");
  const [avKey,setAvKey]=useState("");
  const [keyInput,setKeyInput]=useState("");
  const [demoMode,setDemoMode]=useState(false);
  const [priceData,setPriceData]=useState({});
  const [loading,setLoading]=useState({});
  const [newsData,setNewsData]=useState({});
  const [newsLoading,setNewsLoading]=useState(false);
  const [activeChart,setActiveChart]=useState("price");
  const [activeSide,setActiveSide]=useState("signal");
  const [timeframe,setTimeframe]=useState("7D");
  const [lastUpdate,setLastUpdate]=useState(null);
  const [countdown,setCountdown]=useState(AUTO_REFRESH_SEC);
  const [autoOn,setAutoOn]=useState(false);
  const timerRef=useRef(null), countRef=useRef(null), loadingRef=useRef({});
  const selRef=useRef(selected), avRef=useRef(avKey), demoRef=useRef(demoMode);
  useEffect(()=>{selRef.current=selected;},[selected]);
  useEffect(()=>{avRef.current=avKey;},[avKey]);
  useEffect(()=>{demoRef.current=demoMode;},[demoMode]);

  const raw=priceData[selected]||[];
  const allCloses=raw.map(d=>d.close);
  const allHighs=raw.map(d=>d.high||d.close*1.005);
  const allLows=raw.map(d=>d.low||d.close*0.995);
  const n=allCloses.length;

  // Indicators on full data
  const ema20=calcSMA(allCloses,20);
  const ema50=calcSMA(allCloses,50);
  const rsiArr=calcRSI(allCloses,14);
  const {macd:macdArr,sig:sigArr,hist:histArr}=calcMACD(allCloses);
  const bbArr=calcBB(allCloses,20);
  const {k:stochK,d:stochD}=calcStochastic(allHighs,allLows,allCloses,14,3);
  const {adx:adxArr,pdi:pdiArr,ndi:ndiArr}=calcADX(allHighs,allLows,allCloses,14);
  const cciArr=calcCCI(allHighs,allLows,allCloses,20);

  const comm=COMMODITIES[selected];
  const last=allCloses[n-1]??0, prev=allCloses[n-2]??last;
  const change=last-prev, changePct=prev?(change/prev)*100:0;
  const curRSI=rsiArr[n-1], curHist=histArr[n-1], curSig=sigArr[n-1], curMACD=macdArr[n-1];
  const curEMA20=ema20[n-1], curEMA50=ema50[n-1];
  const curStochK=stochK[n-1], curStochD=stochD[n-1];
  const curADX=adxArr[n-1], curPDI=pdiArr[n-1], curNDI=ndiArr[n-1];
  const curCCI=cciArr[n-1];
  const newsSentiment=newsData[selected]?.sentiment;
  const regime=detectRegime(curADX);
  const signal=n>20?calcSignal(curRSI,curHist,last,curEMA20,curEMA50,curStochK,curStochD,curADX,curPDI,curNDI,curCCI,newsSentiment,regime):null;

  // Chart slicing based on timeframe
  const tf=TIMEFRAMES.find(t=>t.key===timeframe)||TIMEFRAMES[1];
  const chartDays=tf.chartDays;
  const slice=raw.slice(-chartDays);
  const off=n-chartDays;
  const chartData=slice.map((d,i)=>({ date:fmtDate(d.date), close:d.close, ema20:ema20[off+i]??null, ema50:ema50[off+i]??null, bb_upper:bbArr[off+i]?.upper??null, bb_lower:bbArr[off+i]?.lower??null }));
  const rsiChart=slice.map((d,i)=>({ date:fmtDate(d.date), rsi:rsiArr[off+i]??null, stochK:stochK[off+i]??null, stochD:stochD[off+i]??null }));
  const macdChart=slice.map((d,i)=>({ date:fmtDate(d.date), macd:macdArr[off+i]??null, sig:sigArr[off+i]??null, hist:histArr[off+i]??null }));
  const adxChart=slice.map((d,i)=>({ date:fmtDate(d.date), adx:adxArr[off+i]??null, pdi:pdiArr[off+i]??null, ndi:ndiArr[off+i]??null, cci:cciArr[off+i]??null }));

  const analysis=n>20?generateTimeframeAnalysis(allCloses,allHighs,allLows,rsiArr,histArr,ema20,ema50,bbArr,curADX,curPDI,curNDI,curCCI,curStochK,curStochD,signal,regime,timeframe):null;
  const rr=n>20?calcRiskReward(last,bbArr,adxArr,allCloses):null;

  const fetchPrice=useCallback(async(key,silent=false)=>{
    if(loadingRef.current[key]) return;
    loadingRef.current[key]=true;
    if(!silent) setLoading(p=>({...p,[key]:true}));
    try {
      if(demoRef.current||!avRef.current) throw new Error("demo");
      const c=COMMODITIES[key];
      // Twelve Data — time_series endpoint, data sesuai TradingView/Investing.com
      const url=`${TD_BASE}/time_series?symbol=${encodeURIComponent(c.tdSymbol)}&interval=1day&outputsize=120&apikey=${avRef.current}`;
      const j=await(await fetch(url)).json();
      if(j.status!=="ok"||!j.values?.length) throw new Error(j.message||"no data");
      // Twelve Data mengembalikan data terbaru duluan → reverse agar cronologis
      const data=[...j.values].reverse().map(d=>({
        date:d.datetime.slice(0,10),
        close:+d.close,
        high:+d.high,
        low:+d.low
      }));
      setPriceData(p=>({...p,[key]:data}));
    } catch { setPriceData(p=>({...p,[key]:mockData(COMMODITIES[key].base)})); }
    finally { loadingRef.current[key]=false; if(!silent) setLoading(p=>({...p,[key]:false})); setLastUpdate(new Date()); }
  },[]);

  const startAuto=useCallback(()=>{
    clearInterval(timerRef.current); clearInterval(countRef.current);
    setCountdown(AUTO_REFRESH_SEC); setAutoOn(true);
    countRef.current=setInterval(()=>setCountdown(c=>c<=1?AUTO_REFRESH_SEC:c-1),1000);
    timerRef.current=setInterval(()=>{ fetchPrice(selRef.current,true); setCountdown(AUTO_REFRESH_SEC); },AUTO_REFRESH_SEC*1000);
  },[fetchPrice]);
  const stopAuto=useCallback(()=>{ clearInterval(timerRef.current); clearInterval(countRef.current); setAutoOn(false); setCountdown(AUTO_REFRESH_SEC); },[]);

  useEffect(()=>{ if(!priceData[selected]&&!loadingRef.current[selected]) fetchPrice(selected); },[selected,demoMode,avKey]);
  useEffect(()=>()=>{ clearInterval(timerRef.current); clearInterval(countRef.current); },[]);

  async function fetchNews() {
    if(newsLoading) return;
    setNewsLoading(true);
    const c=COMMODITIES[selected];
    try {
      const res=await fetch("https://api.anthropic.com/v1/messages",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({ model:"claude-sonnet-4-20250514", max_tokens:1000,
          tools:[{type:"web_search_20250305",name:"web_search"}],
          messages:[{role:"user",content:`Cari berita terbaru (7 hari) tentang ${c.en} (${c.symbol}) commodity. Analisis sentimen dan HANYA balas JSON valid:\n{"sentiment":"bullish"|"bearish"|"neutral","score":-1.0~1.0,"summary":"2-3 kalimat Bahasa Indonesia","key_factors":["f1","f2","f3"],"price_outlook":"naik"|"turun"|"sideways"}`}]})});
      const j=await res.json();
      const text=j.content?.filter(b=>b.type==="text").map(b=>b.text).join("")||"";
      const match=text.match(/\{[\s\S]*?\}/);
      if(match) setNewsData(p=>({...p,[selected]:JSON.parse(match[0])}));
    } catch { setNewsData(p=>({...p,[selected]:{sentiment:"neutral",score:0,summary:"Gagal memuat. Coba lagi.",key_factors:[],price_outlook:"sideways"}})); }
    finally { setNewsLoading(false); }
  }

  const S={
    app:{minHeight:"100vh",background:"#060910",color:"#c8d6e8",fontFamily:"'IBM Plex Sans','Helvetica Neue',sans-serif",fontSize:13},
    hdr:{background:"#090d18",borderBottom:"1px solid #141e35",padding:"11px 18px",display:"flex",alignItems:"center",gap:12,justifyContent:"space-between",position:"sticky",top:0,zIndex:100},
    logo:{fontSize:15,fontWeight:700,color:"#F59E0B",fontFamily:"monospace"},
    badge:(clr="#34D399")=>({fontSize:10,background:`rgba(0,0,0,0.3)`,border:`1px solid ${clr}44`,color:clr,padding:"2px 8px",borderRadius:20,fontFamily:"monospace"}),
    commTabs:{display:"flex",gap:2,padding:"0 18px",borderBottom:"1px solid #141e35",background:"#090d18",overflowX:"auto"},
    commTab:(a,c)=>({padding:"9px 15px",fontSize:13,fontWeight:a?600:400,color:a?c:"#3d5070",background:"none",border:"none",cursor:"pointer",borderBottom:`2px solid ${a?c:"transparent"}`,transition:"all .15s",fontFamily:"inherit",whiteSpace:"nowrap"}),
    grid:{display:"grid",gridTemplateColumns:"1fr 300px",minHeight:"calc(100vh - 94px)"},
    left:{padding:"16px 18px",borderRight:"1px solid #141e35"},
    right:{padding:12,display:"flex",flexDirection:"column",gap:10,overflowY:"auto",background:"#070b14"},
    card:{background:"#0c1020",border:"1px solid #141e35",borderRadius:9,padding:12},
    lbl:{fontSize:9,color:"#3d5070",textTransform:"uppercase",letterSpacing:".12em",marginBottom:8,fontWeight:600},
    price:{fontSize:30,fontWeight:700,letterSpacing:"-1.5px",fontFamily:"monospace"},
    ch:(p)=>({color:p?"#10B981":"#EF4444",fontSize:12,fontWeight:600,marginLeft:8}),
    sig:(c,bg)=>({background:bg,border:`1px solid ${c}`,borderRadius:8,padding:"11px 13px",textAlign:"center"}),
    btn:(a,ac="#F59E0B")=>({padding:"6px 12px",fontSize:11,fontWeight:600,background:a?ac:"#0c1020",color:a?"#000":"#6080a0",border:`1px solid ${a?ac:"#141e35"}`,borderRadius:6,cursor:"pointer",transition:"all .15s",fontFamily:"inherit"}),
    tfBtn:(a,clr="#F59E0B")=>({padding:"5px 14px",fontSize:11,fontWeight:a?700:500,background:a?`${clr}22`:"transparent",color:a?clr:"#3d5070",border:`1px solid ${a?clr+"55":"#141e35"}`,borderRadius:6,cursor:"pointer",transition:"all .15s",fontFamily:"monospace",letterSpacing:".04em"}),
    input:{background:"#060910",border:"1px solid #141e35",borderRadius:6,color:"#c8d6e8",padding:"6px 10px",fontSize:11,fontFamily:"monospace",outline:"none",width:200},
    row:{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"4px 0",borderBottom:"1px solid #0a0e1a"},
    conclusionBox:(clr)=>({background:`${clr}0d`,border:`1px solid ${clr}33`,borderLeft:`3px solid ${clr}`,padding:"10px 13px",borderRadius:"0 8px 8px 0",marginBottom:8}),
  };

  const news=newsData[selected];
  const CHARTS=["price","rsi+stoch","macd","adx+cci"];
  const xInterval = timeframe==="1D"?2:timeframe==="7D"?6:12;

  return (
    <div style={S.app}>
      <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600;700&display=swap" rel="stylesheet"/>
      <style>{`@keyframes spin{to{transform:rotate(360deg)}} ::-webkit-scrollbar{width:3px;height:3px} ::-webkit-scrollbar-thumb{background:#141e35;border-radius:3px}`}</style>

      {/* HEADER */}
      <div style={S.hdr}>
        <div style={{display:"flex",alignItems:"center",gap:10}}>
          <div style={S.logo}>⬡ KOMODITAS.ID</div>
          <div style={S.badge(autoOn?"#10B981":"#34D399")}>● {demoMode?"DEMO":"LIVE"}</div>
          <div style={{...S.badge(regime.clr),fontSize:9}}>{regime.label}</div>
          {lastUpdate&&<div style={{fontSize:9,color:"#2d3f5a",fontFamily:"monospace"}}>↻ {lastUpdate.toLocaleTimeString("id-ID")}</div>}
        </div>
        {autoOn&&<div style={{display:"flex",alignItems:"center",gap:5,fontSize:11,color:"#3d5070"}}>
          <CountdownRing seconds={countdown} total={AUTO_REFRESH_SEC}/>
          <span style={{fontFamily:"monospace",fontWeight:700,color:countdown<=10?"#EF4444":"#6080a0"}}>{countdown}s</span>
        </div>}
        <div style={{display:"flex",gap:5,alignItems:"center",flexWrap:"wrap"}}>
          <input style={S.input} type="password" placeholder="Twelve Data API Key (free)" value={keyInput}
            onChange={e=>setKeyInput(e.target.value)} onKeyDown={e=>e.key==="Enter"&&(setAvKey(keyInput),setPriceData({}))}
            title="Daftar gratis: twelvedata.com — 800 req/hari, data akurat sesuai TradingView"/>
          <button style={S.btn(!!avKey)} onClick={()=>{setAvKey(keyInput);setPriceData({});}}>Set Key</button>
          <button style={S.btn(demoMode)} onClick={()=>{setDemoMode(!demoMode);setPriceData({});stopAuto();}}>🎮 {demoMode?"Real":"Demo"}</button>
          <button style={S.btn(autoOn,"#10B981")} onClick={()=>autoOn?stopAuto():startAuto()}>{autoOn?"⏸ Stop":"▶ Auto 60s"}</button>
          <button style={S.btn(false)} onClick={()=>{setPriceData({});fetchPrice(selected);}}>↻</button>
        </div>
      </div>

      {/* COMMODITY TABS */}
      <div style={S.commTabs}>
        {Object.entries(COMMODITIES).map(([k,c])=>(
          <button key={k} style={S.commTab(selected===k,c.color)} onClick={()=>setSelected(k)}>
            {c.name}
            {priceData[k]&&<span style={{marginLeft:5,fontSize:9,color:c.color,fontFamily:"monospace"}}>${fmt(priceData[k].at(-1)?.close,2)}</span>}
          </button>
        ))}
      </div>

      {/* MAIN */}
      <div style={S.grid}>
        {/* LEFT */}
        <div style={S.left}>
          {/* Price Header */}
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:14}}>
            <div>
              <div style={S.lbl}>{comm.symbol} · {comm.unit}</div>
              <div style={{display:"flex",alignItems:"baseline"}}>
                <div style={{...S.price,color:comm.color}}>
                  {loading[selected]?<span style={{fontSize:16,color:"#3d5070"}}>Memuat...</span>:`$${fmt(last,last>100?2:4)}`}
                </div>
                {n>1&&<div style={S.ch(change>=0)}>{change>=0?"▲":"▼"} ${Math.abs(change).toFixed(4)} ({changePct>=0?"+":""}{changePct.toFixed(2)}%)</div>}
              </div>
            </div>
            <div style={{display:"flex",gap:14,fontSize:11}}>
              {[["EMA20",fmt(curEMA20,4),curEMA20&&last>curEMA20?"#10B981":"#EF4444"],
                ["EMA50",fmt(curEMA50,4),curEMA50&&last>curEMA50?"#10B981":"#EF4444"],
                ["RSI",curRSI?.toFixed(1)??"—",curRSI<30?"#10B981":curRSI>70?"#EF4444":"#F59E0B"],
                ["ADX",curADX?.toFixed(1)??"—",curADX>=25?"#10B981":curADX>=18?"#F59E0B":"#818CF8"],
              ].map(([l,v,c])=>(
                <div key={l} style={{textAlign:"right"}}>
                  <div style={{color:"#2d3f5a",fontSize:9,textTransform:"uppercase",letterSpacing:".08em"}}>{l}</div>
                  <div style={{color:c,fontFamily:"monospace",fontWeight:700,fontSize:12}}>{v}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Market Regime Banner */}
          <div style={{background:`${regime.clr}10`,border:`1px solid ${regime.clr}30`,borderLeft:`3px solid ${regime.clr}`,borderRadius:"0 7px 7px 0",padding:"7px 12px",marginBottom:12,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
            <div>
              <div style={{fontSize:11,fontWeight:700,color:regime.clr}}>{regime.label}</div>
              <div style={{fontSize:10,color:"#3d5070",marginTop:2}}>{regime.desc}</div>
            </div>
            <div style={{fontSize:10,color:"#3d5070",textAlign:"right"}}>Gunakan: <span style={{color:regime.clr,fontWeight:600}}>{regime.indicators}</span></div>
          </div>

          {/* ─── TIMEFRAME SELECTOR ─── */}
          <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:12}}>
            <span style={{fontSize:9,color:"#3d5070",textTransform:"uppercase",letterSpacing:".1em",fontWeight:600}}>Timeframe</span>
            <div style={{display:"flex",gap:4,background:"#0a0e18",border:"1px solid #141e35",borderRadius:8,padding:3}}>
              {TIMEFRAMES.map(t=>(
                <button key={t.key} style={{
                  padding:"4px 14px",fontSize:11,fontWeight:timeframe===t.key?700:500,
                  background:timeframe===t.key?`${comm.color}22`:"transparent",
                  color:timeframe===t.key?comm.color:"#3d5070",
                  border:`1px solid ${timeframe===t.key?comm.color+"55":"transparent"}`,
                  borderRadius:6,cursor:"pointer",transition:"all .18s",fontFamily:"monospace"
                }} onClick={()=>setTimeframe(t.key)}>
                  {t.label}
                </button>
              ))}
            </div>
            <div style={{fontSize:9,color:"#253450",fontFamily:"monospace"}}>
              Chart: {chartDays} hari terakhir
            </div>
          </div>

          {/* Chart Tabs */}
          <div style={{display:"flex",gap:4,marginBottom:12,flexWrap:"wrap"}}>
            {CHARTS.map(t=>(
              <button key={t} style={{...S.btn(activeChart===t),textTransform:"uppercase",fontSize:9,letterSpacing:".06em"}} onClick={()=>setActiveChart(t)}>{t}</button>
            ))}
          </div>

          {/* PRICE CHART */}
          {activeChart==="price"&&(
            <div style={{...S.card,padding:"13px 6px 8px",marginBottom:13}}>
              <div style={{fontSize:9,color:"#2d3f5a",marginBottom:8,paddingLeft:6}}>Harga · EMA20 · EMA50 · Bollinger Bands — {chartDays} hari</div>
              <ResponsiveContainer width="100%" height={240}>
                <ComposedChart data={chartData} margin={{top:4,right:6,bottom:0,left:6}}>
                  <defs><linearGradient id="pg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={comm.color} stopOpacity={0.22}/><stop offset="100%" stopColor={comm.color} stopOpacity={0.01}/></linearGradient></defs>
                  <CartesianGrid strokeDasharray="2 4" stroke="#0d1525" vertical={false}/>
                  <XAxis dataKey="date" tick={{fill:"#253450",fontSize:9}} tickLine={false} axisLine={false} interval={xInterval}/>
                  <YAxis domain={["auto","auto"]} tick={{fill:"#253450",fontSize:9}} tickLine={false} axisLine={false} width={68} tickFormatter={v=>fmt(v,last>100?0:3)}/>
                  <Tooltip content={<PriceTip/>}/>
                  <Area type="monotone" dataKey="bb_upper" fill="transparent" stroke="#1e2d44" strokeDasharray="2 3" strokeWidth={1} name="BB Upper" dot={false}/>
                  <Area type="monotone" dataKey="bb_lower" fill="transparent" stroke="#1e2d44" strokeDasharray="2 3" strokeWidth={1} name="BB Lower" dot={false}/>
                  <Area type="monotone" dataKey="close" stroke={comm.color} strokeWidth={2} fill="url(#pg)" dot={false} name="Harga"/>
                  <Line type="monotone" dataKey="ema20" stroke="#F59E0B" strokeWidth={1.5} dot={false} name="EMA20" strokeDasharray="4 2"/>
                  <Line type="monotone" dataKey="ema50" stroke="#8B5CF6" strokeWidth={1.5} dot={false} name="EMA50" strokeDasharray="4 2"/>
                </ComposedChart>
              </ResponsiveContainer>
              <div style={{display:"flex",gap:12,paddingLeft:12,marginTop:7}}>
                {[[comm.color,"Harga"],["#F59E0B","EMA20"],["#8B5CF6","EMA50"],["#1e2d44","Bollinger Band"]].map(([c,l])=>(
                  <div key={l} style={{display:"flex",alignItems:"center",gap:4,fontSize:9,color:"#3d5070"}}><div style={{width:12,height:2,background:c}}/>{l}</div>
                ))}
              </div>
            </div>
          )}

          {/* RSI + STOCHASTIC CHART */}
          {activeChart==="rsi+stoch"&&(
            <div style={{marginBottom:13}}>
              <div style={{...S.card,padding:"13px 6px 8px",marginBottom:8}}>
                <div style={{fontSize:9,color:"#2d3f5a",marginBottom:8,paddingLeft:6}}>RSI (14) — Overbought &gt;70 · Oversold &lt;30</div>
                <ResponsiveContainer width="100%" height={120}>
                  <ComposedChart data={rsiChart} margin={{top:4,right:6,bottom:0,left:6}}>
                    <defs><linearGradient id="rg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#F59E0B" stopOpacity={0.18}/><stop offset="100%" stopColor="#F59E0B" stopOpacity={0}/></linearGradient></defs>
                    <CartesianGrid strokeDasharray="2 4" stroke="#0d1525" vertical={false}/>
                    <XAxis dataKey="date" tick={{fill:"#253450",fontSize:9}} tickLine={false} axisLine={false} interval={xInterval}/>
                    <YAxis domain={[0,100]} tick={{fill:"#253450",fontSize:9}} tickLine={false} axisLine={false} width={25}/>
                    <Tooltip content={({active,payload})=>active&&payload?.length?<div style={{background:"#090d18",border:"1px solid #141e35",borderRadius:7,padding:"6px 10px",fontSize:10,fontFamily:"monospace"}}>{payload.map(p=><div key={p.name} style={{color:p.color}}>{p.name}: {p.value?.toFixed(2)}</div>)}</div>:null}/>
                    <ReferenceLine y={70} stroke="#EF4444" strokeDasharray="2 3" strokeWidth={1} label={{value:"70",position:"insideTopRight",fill:"#EF4444",fontSize:8}}/>
                    <ReferenceLine y={30} stroke="#10B981" strokeDasharray="2 3" strokeWidth={1} label={{value:"30",position:"insideBottomRight",fill:"#10B981",fontSize:8}}/>
                    <Area type="monotone" dataKey="rsi" stroke="#F59E0B" strokeWidth={1.5} fill="url(#rg)" dot={false} name="RSI"/>
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              <div style={{...S.card,padding:"13px 6px 8px"}}>
                <div style={{fontSize:9,color:"#2d3f5a",marginBottom:8,paddingLeft:6}}>Stochastic (14,3) — Overbought &gt;80 · Oversold &lt;20</div>
                <ResponsiveContainer width="100%" height={110}>
                  <ComposedChart data={rsiChart} margin={{top:4,right:6,bottom:0,left:6}}>
                    <CartesianGrid strokeDasharray="2 4" stroke="#0d1525" vertical={false}/>
                    <XAxis dataKey="date" tick={{fill:"#253450",fontSize:9}} tickLine={false} axisLine={false} interval={xInterval}/>
                    <YAxis domain={[0,100]} tick={{fill:"#253450",fontSize:9}} tickLine={false} axisLine={false} width={25}/>
                    <Tooltip content={({active,payload})=>active&&payload?.length?<div style={{background:"#090d18",border:"1px solid #141e35",borderRadius:7,padding:"6px 10px",fontSize:10,fontFamily:"monospace"}}>{payload.map(p=><div key={p.name} style={{color:p.color}}>{p.name}: {p.value?.toFixed(2)}</div>)}</div>:null}/>
                    <ReferenceLine y={80} stroke="#EF4444" strokeDasharray="2 3" strokeWidth={1}/>
                    <ReferenceLine y={20} stroke="#10B981" strokeDasharray="2 3" strokeWidth={1}/>
                    <Line type="monotone" dataKey="stochK" stroke="#818CF8" strokeWidth={1.5} dot={false} name="%K"/>
                    <Line type="monotone" dataKey="stochD" stroke="#F59E0B" strokeWidth={1.2} dot={false} name="%D" strokeDasharray="3 2"/>
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {/* MACD CHART */}
          {activeChart==="macd"&&(
            <div style={{...S.card,padding:"13px 6px 8px",marginBottom:13}}>
              <div style={{fontSize:9,color:"#2d3f5a",marginBottom:8,paddingLeft:6}}>MACD (12,26,9) — Histogram hijau = momentum naik · Merah = turun</div>
              <ResponsiveContainer width="100%" height={240}>
                <ComposedChart data={macdChart} margin={{top:4,right:6,bottom:0,left:6}}>
                  <CartesianGrid strokeDasharray="2 4" stroke="#0d1525" vertical={false}/>
                  <XAxis dataKey="date" tick={{fill:"#253450",fontSize:9}} tickLine={false} axisLine={false} interval={xInterval}/>
                  <YAxis tick={{fill:"#253450",fontSize:9}} tickLine={false} axisLine={false} width={55}/>
                  <Tooltip content={({active,payload})=>active&&payload?.length?<div style={{background:"#090d18",border:"1px solid #141e35",borderRadius:7,padding:"6px 10px",fontSize:10,fontFamily:"monospace"}}>{payload.map(p=><div key={p.name} style={{color:p.color}}>{p.name}: {p.value?.toFixed(4)}</div>)}</div>:null}/>
                  <ReferenceLine y={0} stroke="#1e2d44" strokeWidth={1}/>
                  <Bar dataKey="hist" name="Histogram" fill="#10B981" opacity={0.7} radius={[2,2,0,0]}/>
                  <Line type="monotone" dataKey="macd" stroke="#818CF8" strokeWidth={1.8} dot={false} name="MACD"/>
                  <Line type="monotone" dataKey="sig" stroke="#F59E0B" strokeWidth={1.3} dot={false} name="Signal" strokeDasharray="3 2"/>
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* ADX + CCI CHART */}
          {activeChart==="adx+cci"&&(
            <div style={{marginBottom:13}}>
              <div style={{...S.card,padding:"13px 6px 8px",marginBottom:8}}>
                <div style={{fontSize:9,color:"#2d3f5a",marginBottom:8,paddingLeft:6}}>ADX (14) — Kekuatan tren · &gt;25 trending · &lt;18 sideways</div>
                <ResponsiveContainer width="100%" height={120}>
                  <ComposedChart data={adxChart} margin={{top:4,right:6,bottom:0,left:6}}>
                    <CartesianGrid strokeDasharray="2 4" stroke="#0d1525" vertical={false}/>
                    <XAxis dataKey="date" tick={{fill:"#253450",fontSize:9}} tickLine={false} axisLine={false} interval={xInterval}/>
                    <YAxis domain={[0,"auto"]} tick={{fill:"#253450",fontSize:9}} tickLine={false} axisLine={false} width={25}/>
                    <Tooltip content={({active,payload})=>active&&payload?.length?<div style={{background:"#090d18",border:"1px solid #141e35",borderRadius:7,padding:"6px 10px",fontSize:10,fontFamily:"monospace"}}>{payload.map(p=><div key={p.name} style={{color:p.color}}>{p.name}: {p.value?.toFixed(2)}</div>)}</div>:null}/>
                    <ReferenceLine y={25} stroke="#10B981" strokeDasharray="2 3" strokeWidth={1} label={{value:"25 Trending",position:"insideTopRight",fill:"#10B981",fontSize:8}}/>
                    <ReferenceLine y={18} stroke="#F59E0B" strokeDasharray="2 3" strokeWidth={1}/>
                    <Line type="monotone" dataKey="adx" stroke="#F59E0B" strokeWidth={2} dot={false} name="ADX"/>
                    <Line type="monotone" dataKey="pdi" stroke="#10B981" strokeWidth={1.2} dot={false} name="+DI" strokeDasharray="3 2"/>
                    <Line type="monotone" dataKey="ndi" stroke="#EF4444" strokeWidth={1.2} dot={false} name="-DI" strokeDasharray="3 2"/>
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              <div style={{...S.card,padding:"13px 6px 8px"}}>
                <div style={{fontSize:9,color:"#2d3f5a",marginBottom:8,paddingLeft:6}}>CCI (20) — Overbought &gt;+100 · Oversold &lt;-100</div>
                <ResponsiveContainer width="100%" height={110}>
                  <ComposedChart data={adxChart} margin={{top:4,right:6,bottom:0,left:6}}>
                    <defs><linearGradient id="cg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#818CF8" stopOpacity={0.15}/><stop offset="100%" stopColor="#818CF8" stopOpacity={0}/></linearGradient></defs>
                    <CartesianGrid strokeDasharray="2 4" stroke="#0d1525" vertical={false}/>
                    <XAxis dataKey="date" tick={{fill:"#253450",fontSize:9}} tickLine={false} axisLine={false} interval={xInterval}/>
                    <YAxis tick={{fill:"#253450",fontSize:9}} tickLine={false} axisLine={false} width={35}/>
                    <Tooltip content={({active,payload})=>active&&payload?.length?<div style={{background:"#090d18",border:"1px solid #141e35",borderRadius:7,padding:"6px 10px",fontSize:10,fontFamily:"monospace"}}>CCI: {payload[0]?.value?.toFixed(2)}</div>:null}/>
                    <ReferenceLine y={100}  stroke="#EF4444" strokeDasharray="2 3" strokeWidth={1} label={{value:"+100",position:"insideTopRight",fill:"#EF4444",fontSize:8}}/>
                    <ReferenceLine y={-100} stroke="#10B981" strokeDasharray="2 3" strokeWidth={1} label={{value:"-100",position:"insideBottomRight",fill:"#10B981",fontSize:8}}/>
                    <ReferenceLine y={0} stroke="#1e2d44" strokeWidth={1}/>
                    <Area type="monotone" dataKey="cci" stroke="#818CF8" strokeWidth={1.8} fill="url(#cg)" dot={false} name="CCI"/>
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {/* ─── ANALISIS SINGKAT + DUAL CONCLUSIONS ─── */}
          {analysis&&(
            <div style={{...S.card,marginBottom:13}}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
                <div style={S.lbl}>🧠 Analisis — {tf.label}</div>
                {lastUpdate&&<div style={{fontSize:9,color:"#253450",fontFamily:"monospace"}}>{lastUpdate.toLocaleTimeString("id-ID")}</div>}
              </div>

              {/* Stats Grid */}
              <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:7,marginBottom:11}}>
                {analysis.stats.map(s=>(
                  <div key={s.l} style={{background:"#070a14",border:"1px solid #0d1525",borderRadius:7,padding:"8px 10px"}}>
                    <div style={{fontSize:8,color:"#253450",textTransform:"uppercase",letterSpacing:".1em",marginBottom:3}}>{s.l}</div>
                    <div style={{fontFamily:"monospace",fontSize:13,fontWeight:700,color:s.c}}>{s.v}</div>
                  </div>
                ))}
              </div>

              {/* Narrative */}
              <p style={{color:"#5a7090",lineHeight:1.7,fontSize:11.5,marginBottom:13}}>{analysis.narrative}</p>

              {/* ─── SHORT-TERM CONCLUSION ─── */}
              <div style={{marginBottom:4}}>
                <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:6}}>
                  <div style={{width:2,height:14,background:analysis.shortClr,borderRadius:2}}/>
                  <span style={{fontSize:9,color:analysis.shortClr,textTransform:"uppercase",letterSpacing:".14em",fontWeight:700}}>⚡ Kesimpulan Jangka Pendek</span>
                  <span style={{fontSize:9,color:"#253450",fontFamily:"monospace"}}>({tf.label})</span>
                </div>
                <div style={S.conclusionBox(analysis.shortClr)}>
                  <p style={{fontSize:11.5,color:"#7090b0",lineHeight:1.65,margin:0}}>{analysis.shortConclusion}</p>
                </div>
              </div>

              {/* ─── LONG-TERM CONCLUSION ─── */}
              <div>
                <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:6}}>
                  <div style={{width:2,height:14,background:analysis.longClr,borderRadius:2}}/>
                  <span style={{fontSize:9,color:analysis.longClr,textTransform:"uppercase",letterSpacing:".14em",fontWeight:700}}>📊 Kesimpulan Jangka Panjang</span>
                  <span style={{fontSize:9,color:"#253450",fontFamily:"monospace"}}>(tren EMA + momentum)</span>
                </div>
                <div style={S.conclusionBox(analysis.longClr)}>
                  <p style={{fontSize:11.5,color:"#7090b0",lineHeight:1.65,margin:0}}>{analysis.longConclusion}</p>
                </div>
              </div>
            </div>
          )}

          {/* NEWS */}
          <div style={S.card}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
              <div style={S.lbl}>📰 Analisis Berita — Claude AI</div>
              <button style={S.btn(false)} onClick={fetchNews} disabled={newsLoading}>
                {newsLoading?<><span style={{display:"inline-block",width:9,height:9,border:"1.5px solid #253450",borderTopColor:"#F59E0B",borderRadius:"50%",animation:"spin .6s linear infinite",marginRight:5,verticalAlign:"middle"}}/>Menganalisis...</>:"🔍 Cari & Analisis"}
              </button>
            </div>
            {news?(
              <div>
                <div style={{display:"flex",alignItems:"center",gap:7,marginBottom:9}}>
                  <div style={{width:7,height:7,borderRadius:"50%",background:news.sentiment==="bullish"?"#10B981":news.sentiment==="bearish"?"#EF4444":"#F59E0B",flexShrink:0}}/>
                  <span style={{fontWeight:700,color:news.sentiment==="bullish"?"#10B981":news.sentiment==="bearish"?"#EF4444":"#F59E0B",textTransform:"uppercase",fontSize:11,fontFamily:"monospace"}}>{news.sentiment}</span>
                  <div style={{flex:1,height:3,background:"#141e35",borderRadius:3,overflow:"hidden"}}><div style={{width:`${((news.score+1)/2)*100}%`,height:"100%",background:news.sentiment==="bullish"?"#10B981":news.sentiment==="bearish"?"#EF4444":"#F59E0B",borderRadius:3}}/></div>
                  <span style={{fontSize:9,color:"#3d5070",fontFamily:"monospace"}}>{news.score?.toFixed(2)}</span>
                </div>
                <p style={{color:"#5a7090",lineHeight:1.65,marginBottom:9,fontSize:11.5}}>{news.summary}</p>
                <div style={{display:"flex",flexWrap:"wrap",gap:4}}>
                  {news.key_factors?.map((f,i)=><div key={i} style={{background:"rgba(29,186,122,0.06)",border:"1px solid rgba(29,186,122,0.18)",color:"#34D399",fontSize:9,padding:"2px 8px",borderRadius:20}}>{f}</div>)}
                </div>
              </div>
            ):(
              <div style={{color:"#1e2d44",fontSize:11,textAlign:"center",padding:"14px 0"}}>Klik "Cari &amp; Analisis" untuk sinyal dari berita terkini</div>
            )}
          </div>
        </div>

        {/* RIGHT PANEL */}
        <div style={S.right}>
          <div style={{display:"flex",gap:4}}>
            <button style={{...S.btn(activeSide==="signal"),flex:1,fontSize:10}} onClick={()=>setActiveSide("signal")}>📊 Signal</button>
            <button style={{...S.btn(activeSide==="rr"),flex:1,fontSize:10}} onClick={()=>setActiveSide("rr")}>🎯 Risk/Reward</button>
          </div>

          {activeSide==="signal"&&<>
            {/* Signal Box with timeframe label */}
            {signal?(
              <div style={{...S.card,...S.sig(signal.clr,signal.bg)}}>
                <div style={S.lbl}>Sinyal Gabungan · {tf.label}</div>
                <div style={{fontFamily:"monospace",fontSize:20,fontWeight:800,letterSpacing:1,color:signal.clr}}>{signal.label}</div>
                <div style={{fontSize:10,color:"#3d5070",marginTop:2,fontFamily:"monospace"}}>Score: {signal.score>0?"+":""}{signal.score} / ±12</div>
              </div>
            ):<div style={{...S.card,textAlign:"center",color:"#253450",padding:16,fontSize:11}}>Memuat sinyal...</div>}

            {/* Quick timeframe switcher in sidebar */}
            <div style={{...S.card,padding:"8px 10px"}}>
              <div style={S.lbl}>Timeframe Aktif</div>
              <div style={{display:"flex",gap:3}}>
                {TIMEFRAMES.map(t=>(
                  <button key={t.key} style={{
                    flex:1,padding:"5px 0",fontSize:10,fontWeight:timeframe===t.key?700:400,
                    background:timeframe===t.key?`${comm.color}22`:"transparent",
                    color:timeframe===t.key?comm.color:"#3d5070",
                    border:`1px solid ${timeframe===t.key?comm.color+"55":"#141e35"}`,
                    borderRadius:5,cursor:"pointer",transition:"all .15s",fontFamily:"monospace"
                  }} onClick={()=>setTimeframe(t.key)}>{t.label}</button>
                ))}
              </div>
            </div>

            {/* RSI Gauge */}
            <div style={S.card}>
              <div style={S.lbl}>RSI (14)</div>
              <RSIGauge value={curRSI}/>
              <div style={{textAlign:"center",fontSize:10,marginTop:4,fontWeight:600,color:curRSI==null?"#253450":curRSI<30?"#10B981":curRSI>70?"#EF4444":"#F59E0B"}}>
                {curRSI==null?"Belum ada data":curRSI<30?"⚡ Oversold — Potensi Naik":curRSI>70?"⚠️ Overbought — Potensi Turun":"Zona Normal"}
              </div>
            </div>

            {/* Stochastic + CCI */}
            <div style={S.card}>
              <div style={S.lbl}>Stochastic + CCI</div>
              <OscGauge value={curStochK} min={0} max={100} label="Stochastic %K"/>
              <OscGauge value={curCCI} min={-200} max={200} label="CCI (20)"/>
              <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:6,marginTop:8}}>
                {[["Stoch %K",curStochK,curStochK<20?"#10B981":curStochK>80?"#EF4444":"#94A3B8"],
                  ["Stoch %D",curStochD,curStochD<20?"#10B981":curStochD>80?"#EF4444":"#94A3B8"],
                  ["CCI",curCCI,curCCI<-100?"#10B981":curCCI>100?"#EF4444":"#94A3B8"],
                  ["CCI Status",curCCI==null?"—":curCCI>100?"OB":curCCI<-100?"OS":"Normal",curCCI<-100?"#10B981":curCCI>100?"#EF4444":"#475569"],
                ].map(([l,v,c])=>(
                  <div key={l} style={{background:"#070a14",border:"1px solid #0d1525",borderRadius:6,padding:"6px 9px"}}>
                    <div style={{fontSize:8,color:"#253450",textTransform:"uppercase",letterSpacing:".08em",marginBottom:2}}>{l}</div>
                    <div style={{fontFamily:"monospace",fontSize:12,fontWeight:700,color:c}}>{typeof v==="number"?v.toFixed(1):v}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* ADX Panel */}
            <div style={S.card}>
              <div style={S.lbl}>ADX — Kekuatan Tren</div>
              <ADXBar adx={curADX} pdi={curPDI} ndi={curNDI}/>
              <div style={{marginTop:8,fontSize:10,color:regime.clr,fontWeight:600}}>{regime.label} — {regime.regime==="trending"?"Gunakan EMA+MACD":regime.regime==="sideways"?"Gunakan RSI+Stoch+CCI":"Konfirmasi semua indikator"}</div>
            </div>

            {/* MACD */}
            <div style={S.card}>
              <div style={S.lbl}>MACD Status</div>
              {[["MACD Line",curMACD,curMACD>0?"#10B981":"#EF4444"],
                ["Signal Line",curSig,curSig>0?"#10B981":"#EF4444"],
                ["Histogram",curHist,curHist>0?"#10B981":"#EF4444"],
              ].map(([l,v,c])=>(
                <div key={l} style={S.row}>
                  <span style={{color:"#3d5070",fontSize:11}}>{l}</span>
                  <span style={{color:c,fontFamily:"monospace",fontSize:11,fontWeight:600}}>{fmt(v,5)}</span>
                </div>
              ))}
              <div style={{marginTop:6,fontSize:10,fontWeight:600,color:curHist>0?"#10B981":"#EF4444"}}>
                {curHist==null?"—":curHist>0?"↑ Momentum Naik":"↓ Momentum Turun"}
              </div>
            </div>

            {/* EMA */}
            <div style={S.card}>
              <div style={S.lbl}>EMA Crossover</div>
              {[["EMA20",curEMA20],["EMA50",curEMA50]].map(([l,v])=>(
                <div key={l} style={S.row}>
                  <span style={{color:"#3d5070",fontSize:11}}>{l}</span>
                  <div style={{textAlign:"right"}}>
                    <div style={{fontFamily:"monospace",fontSize:11,color:"#c8d6e8"}}>${fmt(v,4)}</div>
                    <div style={{fontSize:9,color:v&&last>v?"#10B981":"#EF4444"}}>{v?last>v?"↑ Di atas":"↓ Di bawah":"—"}</div>
                  </div>
                </div>
              ))}
            </div>

            {/* Breakdown */}
            {signal&&(
              <div style={S.card}>
                <div style={S.lbl}>Breakdown Sinyal</div>
                {signal.reasons.map((r,i)=>(
                  <div key={i} style={{fontSize:10,color:"#3d5070",padding:"3px 0",borderBottom:"1px solid #09111f",display:"flex",gap:5,lineHeight:1.5}}>
                    <span style={{color:"#1e2d44",flexShrink:0}}>•</span>{r}
                  </div>
                ))}
              </div>
            )}

            {/* Dual Conclusion in sidebar */}
            {analysis&&(
              <div style={S.card}>
                <div style={S.lbl}>📋 Ringkasan Kesimpulan</div>
                <div style={{marginBottom:8}}>
                  <div style={{fontSize:9,color:"#3d5070",marginBottom:5,display:"flex",alignItems:"center",gap:5}}>
                    <div style={{width:6,height:6,borderRadius:"50%",background:analysis.shortClr}}/>
                    <span style={{color:analysis.shortClr,fontWeight:700}}>JANGKA PENDEK ({tf.label})</span>
                  </div>
                  <div style={{fontSize:10,color:"#5a7090",lineHeight:1.6,paddingLeft:11}}>{analysis.shortConclusion}</div>
                </div>
                <div style={{borderTop:"1px solid #0d1525",paddingTop:8}}>
                  <div style={{fontSize:9,color:"#3d5070",marginBottom:5,display:"flex",alignItems:"center",gap:5}}>
                    <div style={{width:6,height:6,borderRadius:"50%",background:analysis.longClr}}/>
                    <span style={{color:analysis.longClr,fontWeight:700}}>JANGKA PANJANG</span>
                  </div>
                  <div style={{fontSize:10,color:"#5a7090",lineHeight:1.6,paddingLeft:11}}>{analysis.longConclusion}</div>
                </div>
              </div>
            )}

            {news&&(
              <div style={S.card}>
                <div style={S.lbl}>Sinyal Berita</div>
                <div style={{textAlign:"center",padding:"5px 0"}}>
                  <div style={{fontSize:16,fontWeight:700,fontFamily:"monospace",color:news.sentiment==="bullish"?"#10B981":news.sentiment==="bearish"?"#EF4444":"#F59E0B"}}>
                    {news.price_outlook==="naik"?"📈 NAIK":news.price_outlook==="turun"?"📉 TURUN":"➡️ SIDEWAYS"}
                  </div>
                  <div style={{fontSize:9,color:"#253450",marginTop:3}}>Outlook dari berita terkini</div>
                </div>
              </div>
            )}
          </>}

          {/* RISK/REWARD PANEL */}
          {activeSide==="rr"&&rr&&<>
            <div style={{...S.card,background:"rgba(16,185,129,0.05)",border:"1px solid rgba(16,185,129,0.2)"}}>
              <div style={S.lbl}>🎯 Risk/Reward Calculator</div>
              <div style={{fontSize:9,color:"#3d5070",marginBottom:10}}>Berbasis ATR(20) × 1.5 — sesuaikan dengan risk tolerance kamu</div>
              {[
                ["Harga Saat Ini","$"+fmt(last,last>100?2:4),"#c8d6e8"],
                ["ATR 20 Hari","$"+fmt(rr.atr,4),"#94A3B8"],
                ["Stop Loss (−1.5×ATR)","$"+fmt(rr.stopLoss,last>100?2:4),"#EF4444"],
                ["Target 1 (+1.5×ATR)","$"+fmt(rr.target1,last>100?2:4),"#10B981"],
                ["Target 2 (+3.0×ATR)","$"+fmt(rr.target2,last>100?2:4),"#34D399"],
                ["Risk/Reward Ratio","1 : "+rr.rrRatio,"#F59E0B"],
              ].map(([l,v,c])=>(
                <div key={l} style={{...S.row,padding:"5px 0"}}>
                  <span style={{color:"#3d5070",fontSize:10}}>{l}</span>
                  <span style={{fontFamily:"monospace",fontSize:11,fontWeight:700,color:c}}>{v}</span>
                </div>
              ))}
            </div>
            {rr.bbTarget&&(
              <div style={S.card}>
                <div style={S.lbl}>Bollinger Band Levels</div>
                {[
                  ["BB Upper (Resistance)","$"+fmt(rr.bbTarget,last>100?2:4),"#EF4444"],
                  ["BB Lower (Support)","$"+fmt(rr.bbStop,last>100?2:4),"#10B981"],
                ].map(([l,v,c])=>(
                  <div key={l} style={S.row}>
                    <span style={{color:"#3d5070",fontSize:10}}>{l}</span>
                    <span style={{fontFamily:"monospace",fontSize:11,fontWeight:700,color:c}}>{v}</span>
                  </div>
                ))}
                <div style={{marginTop:10,fontSize:10,color:"#3d5070",lineHeight:1.65}}>
                  💡 Saat harga menyentuh BB Lower dan RSI/Stoch/CCI oversold — entry beli dengan stop di bawah BB Lower.<br/>
                  Saat harga menyentuh BB Upper dan RSI/Stoch/CCI overbought — pertimbangkan ambil profit.
                </div>
              </div>
            )}
            <div style={S.card}>
              <div style={S.lbl}>📐 Position Sizing Guide</div>
              {[
                ["Risk per Trade","1–2% modal"],
                ["Risiko per unit","$"+fmt(Math.abs(last-rr.stopLoss),4)],
                ["Modal $1000 → Risk $10","~"+Math.max(0.001,(10/Math.abs(last-rr.stopLoss))).toFixed(4)+" unit"],
                ["Modal $1000 → Risk $20","~"+Math.max(0.001,(20/Math.abs(last-rr.stopLoss))).toFixed(4)+" unit"],
              ].map(([l,v])=>(
                <div key={l} style={S.row}>
                  <span style={{color:"#3d5070",fontSize:10}}>{l}</span>
                  <span style={{fontFamily:"monospace",fontSize:11,fontWeight:700,color:"#94A3B8"}}>{v}</span>
                </div>
              ))}
            </div>
            <div style={{...S.card,background:"rgba(245,158,11,0.05)",border:"1px solid rgba(245,158,11,0.2)"}}>
              <div style={S.lbl}>📊 Konteks Winrate</div>
              <div style={{fontSize:10,color:"#5a7090",lineHeight:1.75}}>
                <b style={{color:"#F59E0B"}}>Winrate tinggi ≠ profit tinggi</b><br/>
                RR 1:2 dengan winrate 40% → tetap profit.<br/>
                RR 1:1 dengan winrate 60% → tipis.<br/><br/>
                <b style={{color:regime.clr}}>Kondisi pasar: {regime.label}</b><br/>
                {regime.regime==="trending"&&"Trending: ikuti tren, jangan melawan. EMA+MACD+ADX lebih valid."}
                {regime.regime==="sideways"&&"Sideways: beli di support, jual di resistance. RSI+Stoch+CCI+BB lebih valid."}
                {regime.regime==="weaktrend"&&"Tren lemah: tunggu konfirmasi kuat atau kurangi ukuran posisi."}
                {regime.regime==="unknown"&&"Data tidak cukup untuk deteksi kondisi pasar."}
              </div>
            </div>
          </>}

          {activeSide==="rr"&&!rr&&(
            <div style={{...S.card,textAlign:"center",color:"#253450",padding:20,fontSize:11}}>Data belum cukup untuk kalkulasi R/R</div>
          )}

          <div style={{background:`rgba(16,185,129,${autoOn?0.05:0.02})`,border:`1px solid rgba(16,185,129,${autoOn?0.2:0.08})`,borderRadius:7,padding:"8px 10px"}}>
            <div style={{fontSize:9,color:autoOn?"#10B981":"#3d5070",fontWeight:700,marginBottom:3}}>
              {autoOn?"✅ Auto-Refresh Aktif":"ℹ️ Auto-Refresh"}
            </div>
            <div style={{fontSize:9,color:"#3d5070",lineHeight:1.6}}>
              {autoOn?`Refresh tiap ${AUTO_REFRESH_SEC}s · Sisa: ${countdown}s`:"Klik '▶ Auto 60s' untuk refresh otomatis."}
            </div>
          </div>
          <div style={{fontSize:9,color:"#1e2d44",lineHeight:1.7}}>
            📡 Data: <a href="https://twelvedata.com" target="_blank" rel="noreferrer" style={{color:"#253450"}}>Twelve Data</a> — akurat sesuai TradingView · Free: 800 req/hari<br/>
            ⚠️ Hanya referensi edukasi. Bukan saran investasi. Lakukan riset mandiri sebelum trading.
          </div>
        </div>
      </div>
    </div>
  );
}
