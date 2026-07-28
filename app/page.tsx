"use client";

import { useMemo, useState } from "react";

const rules = [
  { code: "A.03.02", name: "节能技术改造", status: "生效中", version: "2025.01" },
  { code: "B.01.04", name: "可再生能源利用", status: "生效中", version: "2025.01" },
  { code: "C.02.01", name: "污染防治与资源循环利用", status: "待审核", version: "2025.07" },
];

const batches = [
  ["GL202507-001", "华北新能装备有限公司", "应报未报", "高", "待处理"],
  ["GL202507-002", "远航物流集团", "分类不一致", "中", "人工复核"],
  ["GL202507-003", "汇川节能科技", "碳减排量异常", "高", "待处理"],
];

export default function Home() {
  const [nav, setNav] = useState("工作台");
  const [material, setMaterial] = useState("借款用于建设年产 8 万吨高效节能电机生产线，其中 3,000 万元用于购置节能生产设备，占本笔贷款总金额 60%。预计年节约电量 1,280 万千瓦时。");
  const [ran, setRan] = useState(true);
  const [approved, setApproved] = useState(false);
  const [notice, setNotice] = useState("");

  const confidence = useMemo(() => material.includes("节能") || material.includes("绿色") ? "高" : "中", [material]);
  const sections = ["工作台", "智能认定", "批量回检", "规则知识库", "溯源日志", "系统设置"];

  const runRecognition = () => {
    setRan(false);
    setNotice("AI 正在解析材料、匹配规则并生成认定结论…");
    window.setTimeout(() => {
      setRan(true);
      setApproved(false);
      setNotice("认定完成：已生成可解释的绿色贷款标签。 ");
    }, 650);
  };

  return (
    <main className="shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark">✦</span><span>绿识 · GreenLens</span></div>
        <p className="brand-sub">绿色贷款智能认定平台</p>
        <nav>
          {sections.map((item) => <button key={item} className={nav === item ? "nav-item active" : "nav-item"} onClick={() => setNav(item)}><span>{item === "工作台" ? "⌂" : item === "智能认定" ? "◎" : item === "批量回检" ? "◫" : item === "规则知识库" ? "▤" : item === "溯源日志" ? "◌" : "⚙"}</span>{item}</button>)}
        </nav>
        <div className="side-foot"><div className="avatar">数</div><div><b>数据经营与管理部</b><small>管理员 · 已登录</small></div></div>
      </aside>

      <section className="content">
        <header className="topbar"><div><span className="crumb">{nav} / </span><b>{nav === "工作台" ? "绿色贷款认定总览" : nav}</b></div><div className="top-actions"><span className="date">2026年7月20日</span><button className="help">? 帮助中心</button><span className="bell">♧</span></div></header>

        {nav !== "工作台" ? <Placeholder name={nav} onBack={() => setNav("工作台")} /> : <>
          <section className="hero"><div><span className="eyebrow">AI AGENT · 认定与溯源闭环</span><h1>让每一笔绿色贷款<br />都有据可依</h1><p>大模型结合规则知识库，完成材料解析、分类认定、占比测算与全链路溯源。</p><button className="primary" onClick={() => document.getElementById("agent")?.scrollIntoView({ behavior: "smooth" })}>开始一笔智能认定 <span>→</span></button></div><div className="hero-orbit"><div className="orbit-ring ring-one"></div><div className="orbit-ring ring-two"></div><div className="orbit-core">AI<br /><small>绿色认定</small></div><span className="orbit-tag tag-a">规则库</span><span className="orbit-tag tag-b">OCR</span><span className="orbit-tag tag-c">可溯源</span></div></section>

          <section className="metrics">
            <Metric label="本月认定笔数" value="1,286" suffix="笔" trend="较上月 +12.4%" />
            <Metric label="绿色贷款识别率" value="92.6" suffix="%" trend="目标值 ≥ 90%" />
            <Metric label="待处理预警" value="23" suffix="项" trend="较昨日 -6 项" warn />
            <Metric label="规则库覆盖度" value="98.2" suffix="%" trend="共 1,436 条规则" />
          </section>

          <section id="agent" className="agent-grid">
            <div className="panel intake"><div className="panel-title"><div><span className="step">01</span><h2>业务材料输入</h2></div><span className="tag">支持 OCR 解析</span></div><p className="muted">粘贴贷款用途，或上传合同、可研报告、发票等材料。</p><textarea value={material} onChange={(e) => setMaterial(e.target.value)} aria-label="贷款材料" /><div className="material-actions"><button className="file-btn">＋ 添加材料</button><span>已识别 3 份材料 · 2,186 字</span></div><button className="primary full" onClick={runRecognition}>✦ 运行 AI 智能认定</button></div>

            <div className="panel result"><div className="panel-title"><div><span className="step mint">02</span><h2>认定结论</h2></div>{ran && <span className="result-pill">● 认定完成</span>}</div>{ran ? <><div className="result-summary"><div className="green-seal">✓<small>绿色标识</small></div><div><h3>建议认定为绿色贷款</h3><p>高置信度 · 建议进入人工确认环节</p></div><div className="score"><b>{confidence}</b><small>置信度</small></div></div><div className="result-details"><Info label="绿色产业分类" value="A.03.02 节能技术改造" /><Info label="绿色融资占比" value="60.0%" /><Info label="预计碳减排量" value="7,680 tCO₂e / 年" /></div><div className="result-buttons"><button className="secondary" onClick={() => setNotice("已打开完整溯源详情。")}>查看溯源详情</button><button className="primary" onClick={() => { setApproved(true); setNotice("已确认认定结果，并已生成待回填记录。"); }}>{approved ? "✓ 已确认" : "确认并回填"}</button></div></> : <div className="loading"><i></i><p>正在识别业务材料与规则依据…</p></div>}</div>
          </section>

          {notice && <div className="notice">{notice}<button onClick={() => setNotice("")}>×</button></div>}

          <section className="lower-grid"><div className="panel trace"><div className="section-head"><div><h2>认定溯源链路</h2><p>每一步判断均保留证据与规则版本</p></div><button className="text-btn">查看全部 →</button></div><div className="trace-flow"><TraceStep n="1" label="材料解析" sub="OCR · 2,186字" /><TraceStep n="2" label="规则匹配" sub="命中 3 条规则" active /><TraceStep n="3" label="推理测算" sub="占比 · 碳减排" active /><TraceStep n="4" label="人工确认" sub={approved ? "已完成" : "待确认"} /></div><div className="evidence"><b>命中依据</b><p>“购置节能生产设备”与《绿色金融支持项目目录》<mark>A.03.02 节能技术改造</mark>适用条件匹配。</p><span>规则版本：2025.01 · 生效日期：2025-01-01</span></div></div>
            <div className="panel alerts"><div className="section-head"><div><h2>批量回检预警</h2><p>最近一次回检：今日 08:30</p></div><span className="alert-count">23</span></div><ul>{batches.map(([id, company, issue, level, state]) => <li key={id}><span className={level === "高" ? "dot high" : "dot"}></span><div><b>{company}</b><small>{id} · {issue}</small></div><button>{state}</button></li>)}</ul><button className="secondary full" onClick={() => setNav("批量回检")}>进入批量回检中心</button></div></section>

          <section className="panel rule-panel"><div className="section-head"><div><h2>规则知识库动态</h2><p>规则更新无需重新训练模型</p></div><button className="text-btn" onClick={() => setNav("规则知识库")}>管理规则库 →</button></div><div className="rule-table"><div className="rule-row head"><span>目录代码</span><span>规则名称</span><span>版本</span><span>状态</span></div>{rules.map(rule => <div className="rule-row" key={rule.code}><b>{rule.code}</b><span>{rule.name}</span><span>{rule.version}</span><em className={rule.status === "生效中" ? "live" : "review"}>{rule.status}</em></div>)}</div></section>
        </>}
      </section>
    </main>
  );
}

function Metric({ label, value, suffix, trend, warn = false }: { label: string; value: string; suffix: string; trend: string; warn?: boolean }) { return <div className="metric"><p>{label}</p><b className={warn ? "warn" : ""}>{value}<small>{suffix}</small></b><span className={warn ? "down" : "up"}>{warn ? "●" : "↗"} {trend}</span></div>; }
function Info({ label, value }: { label: string; value: string }) { return <div><span>{label}</span><b>{value}</b></div>; }
function TraceStep({ n, label, sub, active = false }: { n: string; label: string; sub: string; active?: boolean }) { return <div className="trace-step"><i className={active ? "active" : ""}>{active ? "✓" : n}</i><b>{label}</b><small>{sub}</small></div>; }
function Placeholder({ name, onBack }: { name: string; onBack: () => void }) { return <div className="placeholder"><span className="eyebrow">GREENLENS · INITIAL VERSION</span><h1>{name}</h1><p>该模块已纳入平台信息架构。初版演示可从工作台进入智能认定、查看溯源与批量回检预警。</p><button className="primary" onClick={onBack}>返回工作台</button></div>; }
