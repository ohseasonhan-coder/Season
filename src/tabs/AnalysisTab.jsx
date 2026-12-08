// 재무분석 탭 — 차트 라이브러리(recharts)를 쓰는 유일한 화면이라 별도 파일로 분리하고
// App에서 필요할 때만 불러옵니다(React.lazy). 첫 화면 로딩에서 recharts 약 430KB가 빠집니다.
import React, { useMemo } from "react";
import {
  Area,
  BarChart,
  Bar,
  ComposedChart,
  Line,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";
import {
  AICoachPanel,
  CHART_COLORS,
  ChartTooltip,
  ChartTooltipPct,
  NaturalInsightCard,
  buildAnalysisNLP,
  buildIntegratedCoach,
  clamp,
  fmt,
  fmtPct,
  n,
  pct,
  thisMonthISO,
} from "../seasonCore.jsx";

export default function AnalysisTab({ data, monthlySeries, budgetAnalysis, financialAnalysis, dashboardDetail }) {

  // 월별 수입·지출·순수입 복합 차트
  const monthlyData=monthlySeries.slice(-12).map(r=>({month:r.month.slice(5),수입:r.income,지출:r.expense,순수입:r.net}));

  // 월별 저축률
  const savingsData=monthlySeries.slice(-12).map(r=>({month:r.month.slice(5),저축률:r.income>0?Math.round(r.net/r.income*1000)/10:0,순수입:r.net}));

  // 이번달 카테고리별 지출 파이
  const thisMonth=thisMonthISO();
  const catMap={};
  data.transactions.filter(t=>t.date?.slice(0,7)===thisMonth&&t.type==="지출").forEach(t=>{catMap[t.cat1||"기타"]=(catMap[t.cat1||"기타"]||0)+n(t.amount);});
  const pieData=Object.entries(catMap).map(([name,value])=>({name,value})).sort((a,b)=>b.value-a.value);
  const pieTotal=pieData.reduce((s,d)=>s+d.value,0);
  const RADIAN=Math.PI/180;
  const renderLabel=({cx,cy,midAngle,innerRadius,outerRadius,percent})=>{
    if(percent<0.05) return null;
    const r=innerRadius+(outerRadius-innerRadius)*0.55;
    return <text x={cx+r*Math.cos(-midAngle*RADIAN)} y={cy+r*Math.sin(-midAngle*RADIAN)} fill="#fff" textAnchor="middle" dominantBaseline="central" fontSize={10} fontWeight={600}>{`${(percent*100).toFixed(0)}%`}</text>;
  };

  // 종목별 수익률 수평 바
  const returnData=[...financialAnalysis.rows].filter(r=>n(r.invested)>0).map(r=>({name:r.name.length>8?r.name.slice(0,8)+"…":r.name,수익률:Math.round((r.value-r.invested)/r.invested*1000)/10})).sort((a,b)=>b.수익률-a.수익률);

  // 자연어 요약
  const analysisNLP = useMemo(() => buildAnalysisNLP(monthlySeries, dashboardDetail), [monthlySeries, dashboardDetail]);
  const analysisCoach = useMemo(() => buildIntegratedCoach({ area:"재무분석", data, dashboard:dashboardDetail?.dashboard||{}, dashboardDetail, financialAnalysis, budgetAnalysis, monthlySeries }), [data, dashboardDetail, financialAnalysis, budgetAnalysis, monthlySeries]);

  return (
    <div className="stack">
      {/* ── 자연어 요약 카드 ── */}
      <NaturalInsightCard icon={analysisNLP.icon} title={analysisNLP.title} message={analysisNLP.message} tone={analysisNLP.tone} actions={analysisNLP.actions}/>
      <AICoachPanel coach={analysisCoach}/>
      {/* 1행: 월별 수입·지출 + 저축률 */}
      <div className="g2">
        <div className="card">
          <h3>월별 수입 · 지출 추이</h3>
          {monthlyData.length>0
            ?<ResponsiveContainer width="100%" height={220}>
              <ComposedChart data={monthlyData} margin={{top:8,right:8,bottom:0,left:-16}}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,.06)"/>
                <XAxis dataKey="month" tick={{fontSize:11,fill:"#5a6278"}} axisLine={false} tickLine={false}/>
                <YAxis tick={{fontSize:10,fill:"#5a6278"}} tickFormatter={v=>`${Math.round(v/10000)}만`} axisLine={false} tickLine={false}/>
                <Tooltip content={<ChartTooltip/>}/>
                <Legend wrapperStyle={{fontSize:11,color:"#9ba3b5",paddingTop:8}}/>
                <Bar dataKey="수입" fill="rgba(108,125,255,.75)" radius={[3,3,0,0]}/>
                <Bar dataKey="지출" fill="rgba(255,92,114,.75)" radius={[3,3,0,0]}/>
                <Line type="monotone" dataKey="순수입" stroke="#34d58a" strokeWidth={2.5} dot={{r:3,fill:"#34d58a",strokeWidth:0}} activeDot={{r:5}}/>
              </ComposedChart>
            </ResponsiveContainer>
            :<div className="empty">거래내역을 입력하면 표시됩니다.</div>
          }
        </div>
        <div className="card">
          <h3>월별 저축률 추이</h3>
          <div style={{fontSize:11,color:"var(--text3)",marginBottom:8}}>저축률 = 순수입 / 수입 × 100. 막대는 순수입 절대값.</div>
          {savingsData.length>0
            ?<ResponsiveContainer width="100%" height={200}>
              <ComposedChart data={savingsData} margin={{top:8,right:8,bottom:0,left:-16}}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,.06)"/>
                <XAxis dataKey="month" tick={{fontSize:11,fill:"#5a6278"}} axisLine={false} tickLine={false}/>
                <YAxis yAxisId="left" tick={{fontSize:10,fill:"#5a6278"}} tickFormatter={v=>`${v}%`} domain={["auto","auto"]} axisLine={false} tickLine={false}/>
                <YAxis yAxisId="right" orientation="right" tick={{fontSize:10,fill:"#5a6278"}} tickFormatter={v=>`${Math.round(v/10000)}만`} axisLine={false} tickLine={false}/>
                <Tooltip content={<ChartTooltipPct/>}/>
                <Legend wrapperStyle={{fontSize:11,color:"#9ba3b5",paddingTop:8}}/>
                <Area yAxisId="left" type="monotone" dataKey="저축률" stroke="#6c7dff" fill="rgba(108,125,255,.15)" strokeWidth={2.5} dot={{r:3,fill:"#6c7dff",strokeWidth:0}} activeDot={{r:5}}/>
                <Bar yAxisId="right" dataKey="순수입" fill="rgba(52,213,138,.25)" stroke="#34d58a" strokeWidth={1} radius={[3,3,0,0]} name="순수입(원)"/>
              </ComposedChart>
            </ResponsiveContainer>
            :<div className="empty">거래내역을 입력하면 표시됩니다.</div>
          }
        </div>
      </div>

      {/* 2행: 카테고리 파이 + 종목 수익률 */}
      <div className="g2">
        <div className="card">
          <h3>이번달 카테고리별 지출</h3>
          {pieData.length>0
            ?<div style={{display:"flex",alignItems:"center",gap:16}}>
              <PieChart width={200} height={200}>
                <Pie data={pieData} cx={95} cy={95} innerRadius={52} outerRadius={90} paddingAngle={2} dataKey="value" labelLine={false} label={renderLabel}>
                  {pieData.map((_,i)=><Cell key={i} fill={CHART_COLORS[i%CHART_COLORS.length]}/>)}
                </Pie>
                <Tooltip content={<ChartTooltip/>}/>
              </PieChart>
              <div style={{flex:1,maxHeight:200,overflowY:"auto"}}>
                {pieData.map((d,i)=>{
                  const pct=pieTotal>0?d.value/pieTotal*100:0;
                  const budget=budgetAnalysis.find(b=>b.cat1===d.name);
                  return(
                    <div key={d.name} style={{marginBottom:8}}>
                      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:3}}>
                        <span style={{display:"flex",alignItems:"center",gap:6,fontSize:12}}>
                          <span style={{width:8,height:8,borderRadius:"50%",background:CHART_COLORS[i%CHART_COLORS.length],flexShrink:0,display:"inline-block"}}/>
                          {d.name}
                        </span>
                        <span style={{fontSize:11,color:"var(--text3)",fontVariantNumeric:"tabular-nums"}}>{fmt(d.value)}원 ({pct.toFixed(1)}%)</span>
                      </div>
                      {budget&&<div style={{height:3,background:"rgba(255,255,255,.08)",borderRadius:99,overflow:"hidden"}}>
                        <div style={{height:"100%",width:`${clamp(budget.rate,0,100)}%`,background:budget.status==="초과"?"#ff5c72":budget.status==="주의"?"#f0b429":CHART_COLORS[i%CHART_COLORS.length],borderRadius:99}}/>
                      </div>}
                    </div>
                  );
                })}
              </div>
            </div>
            :<div className="empty">이번 달 지출 데이터가 없습니다.</div>
          }
        </div>
        <div className="card">
          <h3>종목별 수익률</h3>
          {returnData.length>0
            ?<ResponsiveContainer width="100%" height={Math.max(returnData.length*36+40,120)}>
              <BarChart data={returnData} layout="vertical" margin={{top:4,right:40,bottom:0,left:8}}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,.06)" horizontal={false}/>
                <XAxis type="number" tick={{fontSize:10,fill:"#5a6278"}} tickFormatter={v=>`${v}%`} axisLine={false} tickLine={false}/>
                <YAxis dataKey="name" type="category" tick={{fontSize:11,fill:"#9ba3b5"}} width={90} axisLine={false} tickLine={false}/>
                <Tooltip content={<ChartTooltipPct/>}/>
                <Bar dataKey="수익률" radius={[0,4,4,0]}>
                  {returnData.map((d,i)=><Cell key={i} fill={d.수익률>=0?"#34d58a":"#ff5c72"} opacity={0.85}/>)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
            :<div className="empty">보유 종목이 없습니다.</div>
          }
        </div>
      </div>

      {/* 3행: 월별 수지 표 + 리스크 분석 표 */}
      <div className="g2">
        <div className="card">
          <h3>월별 수지 요약 (최근 12개월)</h3>
          <div className="table-wrap">
            <table>
              <thead><tr><th>월</th><th className="td-right">수입</th><th className="td-right">지출</th><th className="td-right">순수입</th><th className="td-right">저축률</th></tr></thead>
              <tbody>
                {monthlySeries.slice(-12).reverse().map(r=>{
                  const rate=r.income>0?r.net/r.income*100:0;
                  return(
                    <tr key={r.month}>
                      <td className="td-name">{r.month}</td>
                      <td className="td-right td-mono text-green">{fmt(r.income)}</td>
                      <td className="td-right td-mono text-red">{fmt(r.expense)}</td>
                      <td className={`td-right td-mono ${r.net>=0?"text-green":"text-red"}`}>{fmt(r.net)}</td>
                      <td className="td-right td-mono" style={{color:rate>=20?"var(--green)":rate>=0?"var(--amber)":"var(--red)"}}>{fmtPct(rate)}</td>
                    </tr>
                  );
                })}
                {!monthlySeries.length&&<tr><td colSpan={5}><div className="empty">데이터 없음</div></td></tr>}
              </tbody>
            </table>
          </div>
        </div>
        <div className="card">
          <h3>포트폴리오 리스크 분석</h3>
          <div className="table-wrap">
            <table>
              <thead><tr><th>종목</th><th className="td-right">평가금액</th><th className="td-right">비중</th><th className="td-right">-1σ 손실</th><th className="td-right">-2σ 손실</th><th>상태</th></tr></thead>
              <tbody>
                {financialAnalysis.rows.map(r=>(
                  <tr key={r.id}>
                    <td className="td-name">{r.name}</td>
                    <td className="td-right td-mono">{fmt(r.value)}</td>
                    <td className="td-right td-mono">{fmtPct(r.weight*100)}</td>
                    <td className="td-right td-mono text-red">{fmt(r.loss1)}</td>
                    <td className="td-right td-mono text-red">{fmt(r.loss2??r.loss1*2)}</td>
                    <td><span className={`badge ${r.state==="쏠림 경고"?"badge-red":r.state==="주의"?"badge-amber":"badge-green"}`}>{r.state}</span></td>
                  </tr>
                ))}
                {!financialAnalysis.rows.length&&<tr><td colSpan={6}><div className="empty">포트폴리오 없음</div></td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* 4행: 자산군 비중 바 + 요약 */}
      <div className="g2">
        <div className="card">
          <h3>투자 자산군 비중</h3>
          {Object.entries(financialAnalysis.byClass).length>0
            ?<ResponsiveContainer width="100%" height={Math.max(Object.keys(financialAnalysis.byClass).length*40+40,120)}>
              <BarChart data={Object.entries(financialAnalysis.byClass).map(([k,v])=>({name:k,평가금액:v}))} layout="vertical" margin={{top:4,right:16,bottom:0,left:8}}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,.06)" horizontal={false}/>
                <XAxis type="number" tick={{fontSize:10,fill:"#5a6278"}} tickFormatter={v=>`${Math.round(v/10000)}만`} axisLine={false} tickLine={false}/>
                <YAxis dataKey="name" type="category" tick={{fontSize:11,fill:"#9ba3b5"}} width={72} axisLine={false} tickLine={false}/>
                <Tooltip content={<ChartTooltip/>}/>
                <Bar dataKey="평가금액" radius={[0,4,4,0]}>
                  {Object.keys(financialAnalysis.byClass).map((_,i)=><Cell key={i} fill={CHART_COLORS[i%CHART_COLORS.length]} opacity={0.85}/>)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
            :<div className="empty">포트폴리오를 입력하세요.</div>
          }
        </div>
        <div className="card">
          <h3>재무 요약</h3>
          <div style={{display:"flex",flexDirection:"column",gap:10}}>
            {[
              ["총 평가금액","var(--text)",fmt(financialAnalysis.total)+"원"],
              ["총 매입원금","var(--text)",fmt(financialAnalysis.rows.reduce((s,r)=>s+r.invested,0))+"원"],
            ].map(([l,c,v])=><div key={l} className="stat-row"><span className="stat-label">{l}</span><span className="stat-value" style={{color:c}}>{v}</span></div>)}
            <div className="stat-row"><span className="stat-label">총 평가손익</span><span className="stat-value" style={{color:financialAnalysis.total-financialAnalysis.rows.reduce((s,r)=>s+r.invested,0)>=0?"var(--green)":"var(--red)"}}>{fmt(financialAnalysis.total-financialAnalysis.rows.reduce((s,r)=>s+r.invested,0))}원</span></div>
            <div className="stat-row"><span className="stat-label">종목 수</span><span className="stat-value">{data.portfolio.length}개</span></div>
            <div className="stat-row"><span className="stat-label">주의·경고 종목</span><span className="stat-value" style={{color:financialAnalysis.rows.filter(r=>r.state!=="정상").length>0?"var(--amber)":"var(--green)"}}>{financialAnalysis.rows.filter(r=>r.state!=="정상").length}개</span></div>
            <div style={{height:1,background:"rgba(255,255,255,.06)",margin:"4px 0"}}/>
            <div className="stat-row"><span className="stat-label">6개월 평균 수입</span><span className="stat-value text-green">{fmt(dashboardDetail.avgIncome)}원</span></div>
            <div className="stat-row"><span className="stat-label">6개월 평균 지출</span><span className="stat-value text-red">{fmt(dashboardDetail.avgExpense)}원</span></div>
            <div className="stat-row"><span className="stat-label">6개월 평균 저축률</span><span className="stat-value" style={{color:dashboardDetail.avgIncome>0&&dashboardDetail.avgNet/dashboardDetail.avgIncome*100>=20?"var(--green)":"var(--amber)"}}>{fmtPct(dashboardDetail.avgIncome>0?dashboardDetail.avgNet/dashboardDetail.avgIncome*100:0)}</span></div>
          </div>
        </div>
      </div>
    </div>
  );
}
