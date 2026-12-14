const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const sl = (ms) => new Promise((r) => setTimeout(r, ms));
async function J(u, o, n = 2) {
  for (let i = 0; ; i++) {
    const c = new AbortController(), t = setTimeout(() => c.abort(), 20000);
    try {
      const r = await fetch(u, { ...o, signal: c.signal });
      if (r.status === 429 && i < n) { await sl(1000 * (i + 1)); continue; }
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.json();
    } catch (e) { if (i >= n) throw e; await sl(600); } finally { clearTimeout(t); }
  }
}
// ClinVar requests go through a Cloudflare Pages Function (functions/ncbi/[[path]].js), which adds the NCBI_API_KEY
// environment variable on the server so the key never reaches the browser. Without the function, the app calls NCBI directly.
const NCBI_PROXY = "/ncbi/";
let useProxy = typeof location !== "undefined" && /^https?:$/.test(location.protocol), gap = 360;
const N = { P: "Pathogenic", LP: "Likely pathogenic", V: "Uncertain significance", LB: "Likely benign", B: "Benign" };
const FIL = { P: "clinsig_pathogenic", LP: "clinsig_likely_pathogenic", V: "clinsig_vus", LB: "clinsig_likely_benign", B: "clinsig_benign" };
const TABS = [["dash", "Dashboard"], ["gene", "Gene details"], ["mut", "Germline variants"], ["som", "Somatic (cancer)"], ["dis", "Diseases"], ["tx", "Treatments"], ["lit", "Literature"]];
const tabs = () => (S.vq ? [["var", "Variant"], ...TABS] : TABS);
const EU = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/";
const enc = encodeURIComponent;
let S = {}, last = 0;
async function euProxy(p) {
  const r = await fetch(NCBI_PROXY + p);
  if (!r.ok) throw new Error("HTTP " + r.status);
  if (r.headers.get("x-ncbi-keyed") === "1") gap = 120;
  return r.json();
}
const eu = async (p) => {
  const t = Date.now(), s = Math.max(t, last + gap); last = s; await sl(s - t);
  if (useProxy) { try { return await euProxy(p); } catch (e) { if (/HTTP 404|Failed to fetch|NetworkError|Load failed/i.test(String(e && e.message))) useProxy = false; } }
  return J(EU + p);
};
const cls = (d) => { d = (d || "").toLowerCase(); if (d.includes("conflict")) return ""; return d.includes("likely pathogenic") && !d.startsWith("pathogenic") ? "LP" : d.includes("pathogenic") ? "P" : d.includes("uncertain") ? "V" : d.includes("likely benign") ? "LB" : d.includes("benign") ? "B" : ""; };
const stars = (s) => { s = (s || "").toLowerCase(); return s.includes("practice guideline") ? 4 : s.includes("expert panel") ? 3 : s.includes("multiple submitters") && !s.includes("conflict") ? 2 : s.includes("criteria provided") ? 1 : 0; };
const chip = (c) => (c ? `<span class="cl" style="background:var(--${c})">${N[c]}</span>` : '<span class="mut">Other</span>');
const star = (n) => `<span class="st" title="ClinVar review status: ${n} of 4 stars">${"★".repeat(n)}${"☆".repeat(4 - n)}</span>`;
const sk = (n) => '<div class="sk"></div>'.repeat(n || 2);
const fail = (m) => `<div class="err">${m}</div>`;
const stage = (s) => { s = String(s || ""); return /APPROVAL/i.test(s) ? "Approved" : s.toLowerCase().replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) || "Unknown"; };
const rank = (s) => (/APPROVAL/i.test(s || "") ? 9 : +((s || "").match(/\d/) || [0])[0]);

async function clinvar(sym) {
  const g = enc(sym + "[gene]"), cnt = {};
  const r0 = await eu(`esearch.fcgi?db=clinvar&retmode=json&retmax=0&term=${g}`);
  const total = +r0.esearchresult.count;
  for (const k in FIL) { const r = await eu(`esearch.fcgi?db=clinvar&retmode=json&retmax=0&term=${g}+AND+${enc(FIL[k] + "[prop]")}`); cnt[k] = +r.esearchresult.count; }
  const s = await eu(`esearch.fcgi?db=clinvar&retmode=json&retmax=150&term=${g}+AND+(${enc(FIL.P + "[prop]")}+OR+${enc(FIL.LP + "[prop]")})`);
  const ids = s.esearchresult.idlist; let rows = [];
  if (ids.length) {
    const r = await eu(`esummary.fcgi?db=clinvar&retmode=json&id=${ids.join(",")}`);
    rows = ids.map((id) => {
      const x = r.result[id] || {}, c = x.germline_classification || x.clinical_significance || {}, t = x.title || "", pm = t.match(/\(p\.([^)]+)\)/), prot = pm ? pm[1] : "";
      return { id, name: t.replace(/^[A-Z]{2}_\d+(\.\d+)?\([^)]*\):/, "") || "Variant " + id, prot, pos: prot ? +((prot.match(/\d+/) || [0])[0]) : 0,
        type: ((x.molecular_consequence_list || [])[0] || x.obj_type || "Unknown").replace(/ variant$/i, "").replace(/^./, (a) => a.toUpperCase()),
        cls: cls(c.description), rev: stars(c.review_status), dis: (c.trait_set || []).map((q) => q.trait_name).filter((n) => n && !/not (provided|specified)/i.test(n)) };
    });
  }
  return { total, cnt, rows };
}
const OT = "https://api.platform.opentargets.org/api/v4/graphql";
const gql = async (q, v) => { const d = await J(OT, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: q, variables: v }) }); if (d.errors || !d.data || !d.data.target) throw new Error("gql"); return d.data.target; };
const diseases = (id) => gql("query($id:String!){target(ensemblId:$id){associatedDiseases(page:{index:0,size:15}){count rows{score disease{id name}}}}}", { id }).then((t) => t.associatedDiseases);
const drugs = (id) => gql("query($id:String!){target(ensemblId:$id){drugAndClinicalCandidates{count rows{maxClinicalStage drug{id name} diseases{disease{name}}}}}}", { id }).then((t) => t.drugAndClinicalCandidates);
const trials = (sym) => J(`https://clinicaltrials.gov/api/v2/studies?query.term=${enc(sym)}&filter.overallStatus=RECRUITING&pageSize=6&countTotal=true`).then((d) => ({ n: d.totalCount || 0, rows: (d.studies || []).map((s) => ({ id: s.protocolSection.identificationModule.nctId, t: s.protocolSection.identificationModule.briefTitle, ph: ((s.protocolSection.designModule || {}).phases || []).join(", ").replace(/PHASE/g, "Phase ").replace(/_/g, " ") })) }));
const lit = (sym) => J(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${enc(sym + " AND (mutation OR variant)")}&format=json&pageSize=8&sort=${enc("P_PDATE_D desc")}`).then((d) => d.resultList.result);

const CB = "https://www.cbioportal.org/api", STUDY = "msk_impact_2017";
let CANCER = null;
async function cancerMap() {
  if (!CANCER) { const d = await J(`${CB}/studies/${STUDY}/clinical-data?clinicalDataType=SAMPLE&attributeId=CANCER_TYPE&projection=SUMMARY`); const m = {}, tot = {}; d.forEach((x) => { m[x.sampleId] = x.value; tot[x.value] = (tot[x.value] || 0) + 1; }); CANCER = { m, tot, n: d.length }; }
  return CANCER;
}
const MT = { Missense_Mutation: "Missense", Nonsense_Mutation: "Nonsense", Frame_Shift_Del: "Frameshift deletion", Frame_Shift_Ins: "Frameshift insertion", In_Frame_Del: "In-frame deletion", In_Frame_Ins: "In-frame insertion", Splice_Site: "Splice site", Nonstop_Mutation: "Nonstop", Translation_Start_Site: "Start loss" };
const mtype = (t) => MT[t] || String(t || "Other").replace(/_/g, " ");
const TRUNC = new Set(["Nonsense", "Frameshift deletion", "Frameshift insertion", "Splice site", "Nonstop", "Start loss"]);
async function somatic(eid) {
  if (!eid) return { none: true };
  const [cm, mu] = await Promise.all([cancerMap(), J(`${CB}/molecular-profiles/${STUDY}_mutations/mutations?sampleListId=${STUDY}_all&entrezGeneId=${eid}&projection=SUMMARY`)]);
  if (!Array.isArray(mu) || !mu.length) return { none: true, total: cm.n };
  const ss = new Set(mu.map((m) => m.sampleId)), byC = {};
  ss.forEach((x) => { const c = cm.m[x]; if (c) byC[c] = (byC[c] || 0) + 1; });
  const cancers = Object.entries(byC).map(([c, n]) => ({ c, n, tot: cm.tot[c], f: n / cm.tot[c] })).filter((x) => x.tot >= 30).sort((a, b) => b.f - a.f).slice(0, 12);
  const V = {}, types = {};
  mu.forEach((m) => { const t = mtype(m.mutationType); types[t] = (types[t] || 0) + 1; const k = m.proteinChange || ""; if (!k) return; const v = (V[k] = V[k] || { pc: k, n: 0, t, cs: {} }); v.n++; const c = cm.m[m.sampleId]; if (c) v.cs[c] = (v.cs[c] || 0) + 1; });
  const vars = Object.values(V).map((v) => ({ pc: v.pc, n: v.n, t: v.t, pos: +((v.pc.match(/\d+/) || [0])[0]), top: (Object.entries(v.cs).sort((a, b) => b[1] - a[1])[0] || ["–"])[0], cs: v.cs })).sort((a, b) => b.n - a.n);
  return { total: cm.n, mutated: ss.size, pct: ((ss.size / cm.n) * 100).toFixed(1), cancers, types, vars, tot: cm.tot };
}
const CV = "https://civicdb.org/api/graphql";
const LV = { A: "Validated", B: "Clinical" };
const SIG = { SENSITIVITYRESPONSE: "Sensitivity or response", RESISTANCE: "Resistance", REDUCED_SENSITIVITY: "Reduced sensitivity", ADVERSE_RESPONSE: "Adverse response" };
const sig = (x) => SIG[x] || String(x || "").toLowerCase().replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
async function civic(sym) {
  const f = (l) => `evidenceItems(first:100,status:ACCEPTED,evidenceType:PREDICTIVE,variantOrigin:SOMATIC,evidenceLevel:${l},molecularProfileName:$s){totalCount nodes{id significance evidenceDirection disease{name} therapies{name} molecularProfile{name}}}`;
  const d = await J(CV, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: `query($s:String!){gene(entrezSymbol:$s){id name} a:${f("A")} b:${f("B")}}`, variables: { s: sym } }) });
  if (d.errors && !(d.data && d.data.a)) { if (/not found|does not exist|couldn/i.test(JSON.stringify(d.errors))) return { gene: null, rows: [] }; throw new Error("civic"); }
  const rows = [["A", d.data.a], ["B", d.data.b]].flatMap(([l, x]) => ((x && x.nodes) || []).filter((n) => n.molecularProfile && n.molecularProfile.name.split(/\s+/)[0].split("::").includes(sym)).map((n) => ({ l, v: n.molecularProfile.name, dis: (n.disease && n.disease.name) || "–", th: n.therapies.map((t) => t.name).join(" + ") || "–", sig: n.significance, dir: n.evidenceDirection })));
  return { gene: d.data.gene, rows };
}
function civicCard(g) {
  return `<div class="card"><h3>Somatic treatment evidence for ${esc(g.symbol)} (CIViC)</h3>` + ST(S.cvc, "Treatment evidence couldn’t be loaded from CIViC.", (c) => {
    if (!c.gene) return `<p>CIViC has no entry for ${esc(g.symbol)}.</p>`;
    const rows = [...c.rows].sort((a, b) => a.l.localeCompare(b.l));
    return (rows.length ? `<div class="tw"><table><thead><tr><th>Variant</th><th>Cancer type</th><th>Therapy</th><th>Effect</th><th>Level</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(r.v.replace(/^v::/, "any partner::"))}${/::|fusion/i.test(r.v) ? ' <span class="chip">Fusion</span>' : ""}</td><td>${esc(r.dis)}</td><td>${esc(r.th)}</td><td>${esc(sig(r.sig))}${r.dir === "SUPPORTS" ? "" : ' <span class="mut">(evidence does not support)</span>'}</td><td><span class="cl" style="background:${r.l === "A" ? "var(--ac)" : "#5aa9b5"}">${r.l} ${LV[r.l]}</span></td></tr>`).join("")}</tbody></table></div>` : `<p>No level A or B somatic treatment evidence is listed in CIViC for ${esc(g.symbol)}.</p>`) + `<p class="mut">Strongest evidence only: level A (validated) and level B (clinical). <a href="https://civicdb.org/genes/${c.gene.id}/summary" target="_blank" rel="noopener">See all evidence on CIViC</a>. Curated evidence can lag new approvals, so confirm against current guidelines.</p>`;
  }) + `</div>`;
}
function slolli(vars) {
  const pts = {}; vars.forEach((v) => { if (v.pos) { const o = (pts[v.pos] = pts[v.pos] || { n: 0, pc: v.pc, t: v.t, best: 0 }); o.n += v.n; if (v.n > o.best) { o.best = v.n; o.pc = v.pc; o.t = v.t; } } });
  const ks = Object.keys(pts).map(Number).sort((a, b) => a - b); if (!ks.length) return '<p class="mut">No protein positions are available for these mutations.</p>';
  const mxp = Math.max(...ks) * 1.04, mxn = Math.max(...ks.map((k) => pts[k].n)), W = 720, H = 210, L = 16, B = 30, sx = (p) => (L + (p / mxp) * (W - 2 * L)).toFixed(1);
  const col = (t) => (t === "Missense" ? "var(--ac)" : TRUNC.has(t) ? "var(--P)" : "var(--V)");
  const top = new Set([...ks].sort((a, b) => pts[b].n - pts[a].n).slice(0, 3));
  let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Somatic mutations along the protein"><line x1="${L}" x2="${W - L}" y1="${H - B}" y2="${H - B}" stroke="#d0e1dc" stroke-width="4"/>`;
  ks.forEach((p) => { const o = pts[p], h = 14 + (Math.log(1 + o.n) / Math.log(1 + mxn)) * (H - B - 56), r = 4 + 8 * Math.sqrt(o.n / mxn), x = sx(p), y = H - B - h; s += `<g><title>${esc(o.pc)}: ${o.n} mutation${o.n > 1 ? "s" : ""} at amino acid ${p}</title><line x1="${x}" x2="${x}" y1="${H - B}" y2="${y}" stroke="#51676e"/><circle cx="${x}" cy="${y}" r="${r.toFixed(1)}" fill="${col(o.t)}" fill-opacity=".85"/>${top.has(p) ? `<text x="${x}" y="${(y - r - 5).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="600" fill="#0f2a33">${esc(o.pc)}</text>` : ""}</g>`; });
  return s + `<text x="${L}" y="${H - 8}" fill="#51676e" font-size="11">1</text><text x="${W - L}" y="${H - 8}" fill="#51676e" font-size="11" text-anchor="end">${Math.round(mxp)} amino acids</text></svg>`;
}
async function fusions(eid) {
  if (!eid) return { none: true };
  const id = Number(eid);
  const [cm, sv] = await Promise.all([cancerMap(), J(`${CB}/structural-variant/fetch`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ entrezGeneIds: [id], molecularProfileIds: [`${STUDY}_structural_variants`] }) })]);
  if (!Array.isArray(sv) || !sv.length) return { none: true, total: cm.n };
  const all = new Set(), P = {}, byC = {};
  sv.forEach((r) => {
    all.add(r.sampleId);
    const own1 = Number(r.site1EntrezGeneId) === id, pid = Number(own1 ? r.site2EntrezGeneId : r.site1EntrezGeneId), sym = (own1 ? r.site2HugoSymbol : r.site1HugoSymbol) || "";
    const k = pid === id ? "__same" : sym || "__none", o = (P[k] = P[k] || { k, s: new Set(), cls: {}, cs: {} });
    o.s.add(r.sampleId); const vc = r.variantClass || "Other"; o.cls[vc] = (o.cls[vc] || 0) + 1;
    const c = cm.m[r.sampleId]; if (c) o.cs[c] = (o.cs[c] || 0) + 1;
  });
  all.forEach((x) => { const c = cm.m[x]; if (c) byC[c] = (byC[c] || 0) + 1; });
  const top = (o) => (Object.entries(o).sort((a, b) => b[1] - a[1])[0] || ["–"])[0];
  const partners = Object.values(P).map((o) => ({ k: o.k, n: o.s.size, cls: top(o.cls).toLowerCase().replace(/^./, (c) => c.toUpperCase()), top: top(o.cs) })).sort((a, b) => b.n - a.n);
  const cancers = Object.entries(byC).map(([c, n]) => ({ c, n, tot: cm.tot[c], f: n / cm.tot[c] })).filter((x) => x.tot >= 30).sort((a, b) => b.f - a.f).slice(0, 8);
  return { total: cm.n, n: all.size, pct: ((all.size / cm.n) * 100).toFixed(1), partners, cancers };
}
function fusCard() {
  const g = S.g;
  return ST(S.fu, "Fusion data couldn’t be loaded from cBioPortal.", (f) => {
    if (f.none) return `<div class="card"><h3>Fusions and structural rearrangements</h3><p>No fusions or rearrangements involving ${esc(g.symbol)} were reported in the MSK-IMPACT cohort.</p></div>`;
    const lab = (k) => (k === "__same" ? `${esc(g.symbol)} (same gene, internal rearrangement)` : k === "__none" ? "Partner not specified" : `<b>${esc(k)}</b>`), mx = f.cancers[0] ? f.cancers[0].f : 1;
    return `<div class="card"><h3>Fusions and structural rearrangements of ${esc(g.symbol)}</h3><div class="stats"><div><b>${f.pct}%</b><span>Tumors with a rearrangement</span></div><div><b>${f.n.toLocaleString()}</b><span>Tumors affected</span></div><div><b>${f.partners[0].k === "__same" || f.partners[0].k === "__none" ? "–" : esc(f.partners[0].k)}</b><span>Most common partner gene${f.partners[0].k === "__same" || f.partners[0].k === "__none" ? " (none named)" : " (" + f.partners[0].n + " tumors)"}</span></div></div>
 <div class="two"><div class="tw"><table><thead><tr><th>Partner</th><th>Tumors</th><th>Event</th><th>Most common cancer type</th></tr></thead><tbody>${f.partners.slice(0, 10).map((x) => `<tr><td>${lab(x.k)}</td><td>${x.n}</td><td>${esc(x.cls)}</td><td>${esc(x.top)}</td></tr>`).join("")}</tbody></table></div><div>${f.cancers.map((x) => `<div class="bar" title="${x.n} of ${x.tot} tumors"><span>${esc(x.c)}</span><span><u style="width:${(x.f / mx) * 100}%"></u></span><span>${(x.f * 100).toFixed(1)}%</span></div>`).join("") || '<p class="mut">Not enough tumors per cancer type.</p>'}</div></div>
 <p class="mut">Calls come from DNA sequencing in the MSK-IMPACT cohort, which can miss fusions that RNA-based tests detect. A partner shown as the same gene means a rearrangement inside the gene, such as an internal deletion. The event column is the most common structural type reported for that partner.</p></div>`;
  });
}
const AA = { Ala: "A", Arg: "R", Asn: "N", Asp: "D", Cys: "C", Gln: "Q", Glu: "E", Gly: "G", His: "H", Ile: "I", Leu: "L", Lys: "K", Met: "M", Phe: "F", Pro: "P", Ser: "S", Thr: "T", Trp: "W", Tyr: "Y", Val: "V", Ter: "*" };
const AA3 = Object.fromEntries(Object.entries(AA).map(([k, v]) => [v, k]));
function normVar(t) {
  let x = String(t || "").trim().replace(/^p\./i, "").replace(/\s+/g, " ");
  x = x.replace(/([A-Z][a-z]{2})(\d+)/g, (m, a, n) => (AA[a] ? AA[a] + n : m)).replace(/(\d+)([A-Z][a-z]{2})(?![a-z])/g, (m, n, b) => (AA[b] ? n + AA[b] : m));
  if (/^[a-z]\d+[a-z*]?$/i.test(x)) x = x.toUpperCase();
  const protein = /^[A-Z]\d+/.test(x), codonOnly = /^[A-Z]\d+$/.test(x), sub = x.match(/^([A-Z])(\d+)([A-Z*])$/);
  return { text: x, protein, codonOnly, codon: protein ? x.match(/^[A-Z]\d+/)[0] : "", three: sub && AA3[sub[1]] && AA3[sub[3]] ? AA3[sub[1]] + sub[2] + AA3[sub[3]] : "", freqOk: !!sub || codonOnly };
}
function parseQ(t) { const s = String(t || "").trim(), m = s.match(/^([A-Za-z0-9-]+)(?:[\s:]+(.+))?$/); return m ? { gene: m[1], variant: (m[2] || "").trim() } : { gene: s, variant: "" }; }
function go(t) { const q = parseQ(t); load(q.gene, q.variant); }
async function civicVariant(sym, vq) {
  const f = (alias, v, l) => `${alias}:evidenceItems(first:100,status:ACCEPTED,evidenceType:PREDICTIVE,evidenceLevel:${l},molecularProfileName:$${v}){nodes{id significance evidenceDirection disease{name} therapies{name} molecularProfile{name}}}`;
  const needC = vq.protein && !vq.codonOnly && vq.codon, e = vq.codonOnly ? `${sym} ${vq.codon}` : `${sym} ${vq.text}`;
  const q = `query($e:String!${needC ? ",$c:String!" : ""}){${["A", "B", "C"].map((l) => f("e" + l, "e", l)).join(" ")} ${needC ? ["A", "B"].map((l) => f("c" + l, "c", l)).join(" ") : ""}}`;
  const d = await J(CV, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: q, variables: needC ? { e, c: `${sym} ${vq.codon}` } : { e } }) });
  if (!d.data) throw new Error("civic");
  const seen = new Set(), low = (x) => x.toLowerCase(), out = [];
  ["eA", "eB", "eC", "cA", "cB"].forEach((k) => ((d.data[k] && d.data[k].nodes) || []).forEach((n) => {
    if (seen.has(n.id) || !n.molecularProfile) return;
    const name = n.molecularProfile.name; if (/ AND /.test(name)) return;
    const first = low(name.split(" OR ")[0].trim()), me = low(`${sym} ${vq.text}`), mc = low(`${sym} ${vq.codon}`);
    const match = first === me ? "exact" : vq.codonOnly && first.startsWith(mc) && !/^\d/.test(first.slice(mc.length)) ? "codon" : needC && first === mc ? "codon" : !vq.protein && first.startsWith(me) ? "exact" : "";
    if (!match) return; seen.add(n.id);
    out.push({ l: k[1], v: name, dis: (n.disease && n.disease.name) || "–", th: n.therapies.map((t) => t.name).join(" + ") || "–", sig: n.significance, dir: n.evidenceDirection, match });
  }));
  return { rows: out };
}
async function clinvarVariant(sym, vq) {
  if (!vq.three) return { rows: [], na: true };
  const s = await eu(`esearch.fcgi?db=clinvar&retmode=json&retmax=5&term=${enc(`${sym}[gene] AND "p.${vq.three}"[Variant name]`)}`);
  const ids = s.esearchresult.idlist; if (!ids.length) return { rows: [] };
  const r = await eu(`esummary.fcgi?db=clinvar&retmode=json&id=${ids.join(",")}`);
  return { rows: ids.map((id) => ({ id, x: r.result[id] })).filter((o) => o.x && (o.x.title || "").includes(`(p.${vq.three})`)).map((o) => ({ id: o.id, title: o.x.title, g: o.x.germline_classification, o: o.x.oncogenicity_classification, i: o.x.clinical_impact_classification })) };
}
const CTYPES = { "Lung": /lung|nsclc|non-small|small cell/i, "Colorectal": /colorectal|colon|rectal|bowel/i, "Melanoma": /melanoma/i, "Breast": /breast/i, "Thyroid": /thyroid/i, "Ovarian": /ovar/i, "Prostate": /prostate/i, "Pancreatic": /pancrea/i, "Gastric or esophageal": /gastric|stomach|esophag|gastroesoph/i, "Brain (glioma)": /glioma|glioblastoma|brain|astrocytoma/i, "Leukemia or lymphoma": /leuk|lymphoma|myeloma/i, "Bladder or urinary": /bladder|urothel|urinary/i, "Kidney": /kidney|renal/i, "Liver or bile duct": /liver|hepato|bile|cholangio|biliary/i, "Head and neck": /head and neck|oral|laryn|pharyn/i, "Uterine or cervical": /uterine|endometri|cervical/i, "Sarcoma or GIST": /sarcoma|gist|gastrointestinal stromal/i };
const pc1 = (a, b) => (b ? ((a / b) * 100).toFixed(a / b < 0.001 && a ? 2 : 1) + "%" : "–");
function varFreq(sm, vq, rx) {
  if (sm.none) return `<p>No somatic mutations in ${esc(S.g.symbol)} were found in the MSK-IMPACT cohort, so there is no frequency to show.</p>`;
  if (!vq.freqOk) return '<p class="mut">Frequency lookup works for single amino acid changes such as V600E. For other variant types, see the Somatic (cancer) tab for the whole gene.</p>';
  const cod = new RegExp("^" + vq.codon + "(?!\\d)"), mv = sm.vars.filter((v) => (vq.codonOnly ? cod.test(v.pc.toUpperCase()) : v.pc.toUpperCase() === vq.text.toUpperCase()));
  const n = mv.reduce((a, v) => a + v.n, 0); if (!n) return `<p>${esc(S.g.symbol)} ${esc(vq.text)} was not observed in the ${sm.total.toLocaleString()} tumors of this cohort. That does not mean it is absent in other populations or cohorts.</p>`;
  const agg = {}; mv.forEach((v) => Object.entries(v.cs).forEach(([c, k]) => (agg[c] = (agg[c] || 0) + k)));
  const rows = Object.keys(sm.tot).filter((c) => sm.tot[c] >= 30 && agg[c]).map((c) => ({ c, n: agg[c], tot: sm.tot[c], f: agg[c] / sm.tot[c], hit: rx ? rx.test(c) : false })).sort((a, b) => b.f - a.f).slice(0, 8), mx = rows[0] ? rows[0].f : 1;
  let sel = ""; if (rx) { let a = 0, t = 0; Object.keys(sm.tot).forEach((c) => { if (rx.test(c)) { a += agg[c] || 0; t += sm.tot[c]; } }); sel = `<div><b>${pc1(a, t)}</b><span>In the selected cancer type (${a} of ${t.toLocaleString()} tumors)</span></div>`; }
  return `<div class="stats"><div><b>${n}</b><span>Tumors with this ${vq.codonOnly ? "codon change" : "variant"}</span></div><div><b>${pc1(n, sm.total)}</b><span>Of all ${sm.total.toLocaleString()} tumors</span></div><div><b>${pc1(n, sm.mutated)}</b><span>Of tumors with a ${esc(S.g.symbol)} mutation</span></div>${sel}</div>${rows.map((x) => `<div class="bar" title="${x.n} of ${x.tot} tumors"><span${x.hit ? ' style="font-weight:700"' : ""}>${esc(x.c)}</span><span><u style="width:${(x.f / mx) * 100}%${x.hit ? ";background:var(--LP)" : ""}"></u></span><span>${(x.f * 100).toFixed(1)}%</span></div>`).join("")}<p class="mut">Share of tumors of each cancer type that carry this change, in the MSK-IMPACT cohort.</p>`;
}
function varEvidence(c, rx) {
  const rows = [...c.rows].map((r) => ({ ...r, hit: rx ? rx.test(r.dis) : false })).sort((a, b) => (b.hit - a.hit) || a.l.localeCompare(b.l) || (a.match === "exact" ? -1 : 1) - (b.match === "exact" ? -1 : 1));
  if (!rows.length) return `<p>CIViC lists no level A, B or C therapy evidence for this variant. Check the gene-level evidence in the Treatments tab.</p>`;
  const k = rows.filter((r) => r.hit).length, LVN = { A: "Validated", B: "Clinical", C: "Case study" };
  return (rx ? `<p><b>${k}</b> evidence item${k === 1 ? "" : "s"} in the selected cancer type and <b>${rows.length - k}</b> in other cancer types.</p>` : "") + `<div class="tw"><table><thead><tr><th>Level</th><th>Therapy</th><th>Effect</th><th>Cancer type</th><th>Applies to</th></tr></thead><tbody>${rows.map((r) => `<tr${r.hit ? ' style="background:var(--ac2)"' : ""}><td><span class="cl" style="background:${r.l === "A" ? "var(--ac)" : r.l === "B" ? "#5aa9b5" : "#8a9ba3"}">${r.l} ${LVN[r.l]}</span></td><td>${esc(r.th)}</td><td>${esc(sig(r.sig))}${r.dir === "SUPPORTS" ? "" : ' <span class="mut">(evidence does not support)</span>'}</td><td>${esc(r.dis)}</td><td>${r.match === "exact" ? "This variant" : "Same codon (" + esc(r.v.split(" OR ")[0].replace(/^\S+\s/, "")) + ")"}</td></tr>`).join("")}</tbody></table></div><p class="mut">Highlighted rows match your selected cancer type. Evidence from another cancer type can be informative but is not equivalent to evidence in the patient’s cancer type. Levels: A validated, B clinical, C case study. Source: CIViC.</p>`;
}
function varTab() {
  const g = S.g, vq = S.vq, rx = S.ct ? CTYPES[S.ct] : null, title = `${esc(g.symbol)} ${esc(vq.text)}`;
  const sel = `<div class="tools"><label>Cancer type <select id="ct" aria-label="Cancer type"><option value="">Any cancer type</option>${Object.keys(CTYPES).map((k) => `<option${S.ct === k ? " selected" : ""}>${k}</option>`).join("")}</select></label><button type="button" class="btn" data-act="pdfvar">Save as PDF summary</button><span class="mut" id="pmsg" role="status">Opens the print window. Choose Save as PDF.</span></div>`;
  const cv = ST(S.vc, "ClinVar couldn’t be reached for this variant.", (v) => {
    if (v.na) return '<p class="mut">The ClinVar lookup works for single amino acid changes such as V600E.</p>';
    if (!v.rows.length) return `<p>No ClinVar record was found for ${title}.</p>`;
    const line = (lbl, o) => (o && o.description ? `<dt>${lbl}</dt><dd>${esc(o.description)} ${star(stars(o.review_status))}<br><span class="mut">${esc(o.review_status || "")}${o.last_evaluated ? " · evaluated " + esc(o.last_evaluated.slice(0, 10)) : ""}</span></dd>` : "");
    return v.rows.slice(0, 3).map((r) => `<p><a href="https://www.ncbi.nlm.nih.gov/clinvar/variation/${esc(r.id)}/" target="_blank" rel="noopener"><b>${esc(r.title)}</b></a></p><dl class="dl">${line("Inherited (germline) classification", r.g)}${line("Oncogenicity", r.o)}${line("Somatic clinical impact", r.i)}</dl>`).join("") + `<p class="mut">The same amino acid change can come from different DNA changes, so ClinVar may list more than one record. It also classifies a change separately for inherited disease and for tumors.</p>`;
  });
  return `<div class="card"><h3>${title}</h3><p class="mut">Variant report: how often it occurs in tumors, which therapies have evidence for it, and how ClinVar classifies it.</p>${sel}</div>
 <div class="card"><h3>Where this variant is found</h3>${ST(S.sm, "Somatic data couldn’t be loaded from cBioPortal.", (sm) => varFreq(sm, vq, rx))}</div>
 <div class="card"><h3>Treatment evidence for ${title}</h3>${ST(S.vv, "Treatment evidence couldn’t be loaded from CIViC.", (c) => varEvidence(c, rx))}</div>
 <div class="card"><h3>ClinVar classification</h3>${cv}</div>
 <p class="mut">This summary supports, and does not replace, clinical judgment. Confirm against current guidelines and the full report.</p>`;
}
let REP = { id: 0, items: [], res: [], ct: "", bad: [], skip: [], over: [], running: false }, GENES = {}, SOMS = {};
const REPMAX = 25, FUSRX = /::|fusion|rearrang|translocation/i;
function parseLine(line) {
  if (FUSRX.test(line)) return { fusion: true };
  const parts = line.split(/[\t,;|]+/).map((x) => x.trim()).filter(Boolean), first = parts[0] || "";
  let gene, variant;
  if (/[\s:]/.test(first)) { const q = parseQ(first); gene = q.gene; variant = q.variant; } else if (parts.length >= 2) { gene = first; variant = parts[1]; } else { gene = first; variant = ""; }
  variant = String(variant || "").replace(/\s*\([^)]*\)\s*$/, "").trim();
  const toks = variant.split(/\s+/);
  if (toks.length > 1 && /^(p\.)?[A-Za-z]{1,3}\d+/.test(toks[0])) { const rest = toks.slice(1).join(" "); if (/^[\d.,%\s]+$/.test(rest) || /^(vaf|af)[\s:=]*[\d.,%]+$/i.test(rest)) variant = toks[0]; else return null; }
  if (!/^[A-Za-z][A-Za-z0-9-]{1,14}$/.test(gene || "") || !variant || variant.length > 40) return null;
  const vq = normVar(variant);
  if (!(vq.protein ? /^[A-Z]\d+[A-Za-z0-9*_]*$/.test(vq.text) : /^[A-Za-z0-9 -]+$/.test(variant) && /amplif|delet|loss|exon|skipping|insert|duplic|mutation|express|itd|truncat|inactivat|activat|variant|domain|methylat/i.test(variant))) return null;
  return { gene: gene.toUpperCase(), variant };
}
function parseReport(text) {
  const ok = [], bad = [], skip = [], seen = new Set();
  String(text).split(/\r?\n/).forEach((raw) => {
    const line = raw.trim(); if (!line) return;
    if (/^(gene|symbol|hugo)[\s,;\t|]/i.test(line) && /variant|alteration|mutation|change/i.test(line)) return;
    const m = parseLine(line);
    if (!m) { bad.push(line); return; }
    if (m.fusion) { skip.push(line); return; }
    const k = m.gene + " " + normVar(m.variant).text.toUpperCase(); if (seen.has(k)) return; seen.add(k); ok.push(m);
  });
  return { ok, bad, skip };
}
function repGene(sym) { const k = sym.toUpperCase(); if (!GENES[k]) GENES[k] = J(`https://mygene.info/v3/query?q=${enc("symbol:" + k)}&species=human&size=1&fields=symbol,entrezgene`).then((d) => (d.hits && d.hits[0]) || null).catch((e) => { delete GENES[k]; throw e; }); return GENES[k]; }
function repSom(eid) { const k = String(eid); if (!SOMS[k]) SOMS[k] = somatic(eid).catch((e) => { delete SOMS[k]; throw e; }); return SOMS[k]; }
function repFreq(sm, vq) {
  if (sm.none) return "Not observed in this gene";
  if (!vq.freqOk) return "Not available for this variant type";
  const cod = new RegExp("^" + vq.codon + "(?!\\d)"), n = sm.vars.filter((v) => (vq.codonOnly ? cod.test(v.pc.toUpperCase()) : v.pc.toUpperCase() === vq.text.toUpperCase())).reduce((a, v) => a + v.n, 0);
  return n ? `${pc1(n, sm.total)} (${n} of ${sm.total.toLocaleString()})` : "Not observed";
}
const efx = (r) => (r.dir !== "SUPPORTS" ? " (not supported)" : r.sig === "RESISTANCE" ? " (resistance)" : r.sig === "REDUCED_SENSITIVITY" ? " (reduced sensitivity)" : r.sig === "ADVERSE_RESPONSE" ? " (adverse response)" : "");
async function annotate(it, ct) {
  const rx = ct ? CTYPES[ct] : null, vq = normVar(it.variant), o = { gene: it.gene, variant: vq.text, status: "", rank: 9, lvl: "", ther: "", therAll: "", cohort: "–", clin: "–", note: "", err: false };
  const g = await repGene(it.gene);
  if (!g || !g.symbol) { o.status = "Gene not recognized"; o.rank = 8; o.note = "Use the official gene symbol, for example ERBB2 instead of HER2."; return o; }
  o.gene = g.symbol;
  const [sm, vv, vc] = await Promise.allSettled([repSom(g.entrezgene), civicVariant(g.symbol, vq), clinvarVariant(g.symbol, vq)]);
  if (sm.status === "fulfilled") o.cohort = repFreq(sm.value, vq); else { o.cohort = "Unavailable"; o.err = true; }
  if (vc.status === "fulfilled") {
    const v = vc.value; if (v.na) o.clin = "Not available for this variant type"; else if (!v.rows.length) o.clin = "No record found";
    else { const r = v.rows.find((x) => x.o && x.o.description) || v.rows[0]; o.clin = r.o && r.o.description ? `${r.o.description} (oncogenicity)` : r.g && r.g.description ? `${r.g.description} (germline)` : "Record found, no classification"; }
  } else { o.clin = "Unavailable"; o.err = true; }
  if (vv.status === "fulfilled") {
    const rows = vv.value.rows.map((r) => ({ ...r, hit: rx ? rx.test(r.dis) : false })), best = (a) => a.map((r) => r.l).sort()[0];
    if (!rows.length) { o.status = "No evidence found"; o.rank = 6; }
    else if (rx) { const h = rows.filter((r) => r.hit); if (h.length) { o.lvl = best(h); o.status = `Level ${o.lvl} in ${ct}`; o.rank = "ABC".indexOf(o.lvl); } else { o.lvl = best(rows); o.status = `Evidence in other cancer types (level ${o.lvl})`; o.rank = 3 + "ABC".indexOf(o.lvl); } }
    else { o.lvl = best(rows); o.status = `Level ${o.lvl} evidence`; o.rank = "ABC".indexOf(o.lvl); }
    const ord = [...rows].sort((a, b) => (b.hit - a.hit) || a.l.localeCompare(b.l)), seen = new Set(), th = [];
    ord.forEach((r) => { if (r.th === "–") return; const t = r.th + efx(r); if (!seen.has(t)) { seen.add(t); th.push(t); } });
    o.therAll = th.join("; "); o.ther = th.slice(0, 3).join("; ") + (th.length > 3 ? ` and ${th.length - 3} more` : "");
  } else { o.status = "Treatment evidence unavailable"; o.rank = 7; o.err = true; o.note = "A lookup failed. Use Retry failed rows."; }
  return o;
}
const failRow = (it) => ({ gene: it.gene, variant: it.variant, status: "Lookup failed", rank: 7, lvl: "", ther: "", therAll: "", cohort: "–", clin: "–", note: "A lookup failed. Use Retry failed rows.", err: true });
async function pool(items, n, fn) { let i = 0; await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } })); }
function repIssues(bad, skip, over) {
  const ul = (a) => `<ul>${a.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
  return (bad.length ? `<div class="card"><h3>Couldn’t read ${bad.length} line${bad.length > 1 ? "s" : ""}</h3><p class="mut">Write each variant as a gene and a change, such as BRAF V600E.</p>${ul(bad)}</div>` : "")
    + (skip.length ? `<div class="card"><h3>Fusion or rearrangement lines were not annotated (${skip.length})</h3><p class="mut">Annotating fusions in a report is not supported yet. Search the gene on its own to see fusion partners and frequencies.</p>${ul(skip)}</div>` : "")
    + (over.length ? `<div class="card"><h3>Not annotated: over the ${REPMAX}-variant limit (${over.length})</h3><p class="mut">Run these in a second batch.</p>${ul(over.map((x) => x.gene + " " + x.variant))}</div>` : "");
}
const RCOL = (r) => (r <= 0 ? "var(--ac)" : r === 1 ? "#5aa9b5" : r === 2 ? "#8a9ba3" : r <= 5 ? "#c98a2b" : r === 6 ? "#a3b1b8" : "var(--P)");
function repRows() { return REP.res.filter(Boolean).slice().sort((a, b) => a.rank - b.rank || a.gene.localeCompare(b.gene) || a.variant.localeCompare(b.variant)); }
function repRender() {
  const R = REP, res = repRows(), c = (f) => res.filter(f).length, ct = R.ct;
  const stat = (n, t) => `<div><b>${n}</b><span>${t}</span></div>`;
  const strip = `<div class="stats">${stat(res.length, "Variants annotated")}${stat(c((r) => r.rank <= 1), "Level A or B evidence" + (ct ? " in " + esc(ct) : ""))}${ct ? stat(c((r) => r.rank >= 3 && r.rank <= 5), "Evidence only in other cancer types") : stat(c((r) => r.rank === 2), "Level C evidence only")}${stat(c((r) => r.rank === 6), "No evidence found")}${stat(c((r) => r.rank >= 7), "Could not be looked up")}</div>`;
  const body = res.map((r) => `<tr><td><b>${esc(r.gene)}</b> ${esc(r.variant)}</td><td><span class="cl" style="background:${RCOL(r.rank)}">${esc(r.status)}</span>${r.note ? `<br><span class="mut">${esc(r.note)}</span>` : ""}</td><td>${esc(r.ther || "–")}</td><td>${esc(r.cohort)}</td><td>${esc(r.clin)}</td><td><button type="button" class="chip" data-q="${esc(r.gene + " " + r.variant)}">Open</button></td></tr>`).join("");
  $("#rout").innerHTML = strip + `<div class="card"><h3>Annotated variants${ct ? " (cancer type: " + esc(ct) + ")" : ""}</h3><div class="tools"><button type="button" class="chip" data-act="copy">Copy table</button><button type="button" class="chip" data-act="csv">Download CSV</button><button type="button" class="chip" data-act="pdfrep">Save as PDF summary</button>${res.some((r) => r.err) ? '<button type="button" class="chip" data-act="retry">Retry failed rows</button>' : ""}<span class="mut" id="rmsg" role="status"></span></div><div class="tw"><table><thead><tr><th>Variant</th><th>Evidence status</th><th>Therapies in evidence</th><th>In MSK-IMPACT cohort</th><th>ClinVar</th><th></th></tr></thead><tbody>${body}</tbody></table></div><p class="mut">Rows are ordered by the strength of CIViC treatment evidence. Evidence includes resistance and unsupported findings, which are labeled in the therapies column. This is not a treatment recommendation. Evidence in another cancer type is not equivalent to evidence in the patient’s cancer type. Confirm against the full report and current guidelines. “No evidence found” does not mean a variant has no effect.</p></div>` + repIssues(R.bad, R.skip, R.over);
}
const csvCell = (v) => { v = String(v == null ? "" : v); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
function repTable() { return [["Gene", "Variant", "Evidence status", "Best level", "Therapies in evidence", "Cohort frequency", "ClinVar", "Note"], ...repRows().map((r) => [r.gene, r.variant, r.status, r.lvl, r.therAll, r.cohort, r.clin, r.note])]; }
async function repAct(a) {
  if (a === "pdfvar") { pdfVar(); return; }
  if (a === "pdfrep") { pdfRep(); return; }
  const msg = (t) => { const e = $("#rmsg"); if (e) e.textContent = t; };
  if (a === "csv") {
    const csv = repTable().map((r) => r.map(csvCell).join(",")).join("\r\n"), b = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }), u = URL.createObjectURL(b), l = document.createElement("a");
    l.href = u; l.download = "genelens-report.csv"; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(u), 1000); msg("CSV downloaded.");
  } else if (a === "copy") {
    const t = repTable().map((r) => r.map((x) => String(x == null ? "" : x).replace(/[\t\r\n]+/g, " ")).join("\t")).join("\n");
    try { await navigator.clipboard.writeText(t); msg("Table copied."); } catch (e) { msg("Copy isn’t available in this browser. Use Download CSV."); }
  } else if (a === "retry") {
    if (REP.running) return; const id = REP.id; REP.running = true; msg("Retrying…");
    const idx = REP.res.map((r, i) => (r && r.err ? i : -1)).filter((i) => i >= 0);
    await pool(idx, 3, async (i) => { let r; try { r = await annotate(REP.items[i], REP.ct); } catch (e) { r = failRow(REP.items[i]); } if (REP.id === id) REP.res[i] = r; });
    if (REP.id !== id) return; REP.running = false; repRender();
  }
}
function openReport() {
  $("#home").hidden = true; $("#res").hidden = true; $("#rep").hidden = false; history.replaceState(null, "", "#report"); window.scrollTo(0, 0);
}
async function runReport() {
  if (REP.running) return;
  const text = $("#rt").value || "", ct = $("#rct").value;
  if (!text.trim()) { $("#rout").innerHTML = fail("Paste at least one variant, for example BRAF V600E."); return; }
  if (text.length > 20000) { $("#rout").innerHTML = fail("That is too much text. Paste only the variant lines, up to 25 variants."); return; }
  const { ok, bad, skip } = parseReport(text);
  if (!ok.length) { $("#rout").innerHTML = fail("No readable variants were found. Write each variant as a gene and a change, such as BRAF V600E.") + repIssues(bad, skip, []); return; }
  const items = ok.slice(0, REPMAX), over = ok.slice(REPMAX), id = REP.id + 1;
  REP = { id, items, res: new Array(items.length), ct, bad, skip, over, running: true }; SOMS = {};
  $("#rgo").disabled = true; $("#rgo").textContent = "Annotating…";
  $("#rout").innerHTML = `<div class="card" role="status"><p id="rst">Annotated 0 of ${items.length}</p><div class="pg"><i id="rpg"></i></div></div>`;
  let done = 0;
  try {
    await pool(items, 3, async (it, k) => {
      let r; try { r = await annotate(it, ct); } catch (e) { r = failRow(it); }
      if (REP.id !== id) return; REP.res[k] = r; done++;
      const a = $("#rst"), b = $("#rpg"); if (a) a.textContent = `Annotated ${done} of ${items.length}`; if (b) b.style.width = Math.round((done / items.length) * 100) + "%";
    });
  } finally { if (REP.id === id) { REP.running = false; $("#rgo").disabled = false; $("#rgo").textContent = "Annotate"; } }
  if (REP.id === id) repRender();
}
const pvDate = () => new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
let PV_DONE = null, ORIGT = null;
function printView(html, title) {
  const pv = $("#pv"); if (!pv) return false;
  if (PV_DONE) PV_DONE();
  if (ORIGT === null) ORIGT = document.title;
  pv.innerHTML = html;
  const done = () => { pv.innerHTML = ""; document.title = ORIGT; window.removeEventListener("afterprint", done); clearTimeout(tm); if (PV_DONE === done) PV_DONE = null; }, tm = setTimeout(done, 300000);
  PV_DONE = done; window.addEventListener("afterprint", done);
  document.title = ("GeneLens " + title).replace(/[^\w .-]/g, "").trim();
  window.print(); return true;
}
const pvLv = (l) => `<span class="lv" style="background:${l === "A" ? "#0b7285" : l === "B" ? "#5aa9b5" : "#8a9ba3"}">${esc(l)}</span>`;
const pvHead = (kind) => `<div class="ph"><b>GeneLens</b><span>${esc(kind)}, ${esc(pvDate())}</span></div>`;
const pvFoot = (src) => `<div class="notes">Notes</div><p class="fine">Sources: ${src}. Data retrieved ${esc(new Date().toLocaleString())}. This summary is for research and education. It supports, and does not replace, clinical judgment, the full laboratory report and current clinical guidelines. Curated evidence can lag new approvals. Evidence in another cancer type is not equivalent to evidence in the patient’s cancer type.</p>`;
function varAgg(sm, vq) {
  if (!sm || sm.none || !vq.freqOk) return null;
  const cod = new RegExp("^" + vq.codon + "(?!\\d)"), agg = {};
  sm.vars.filter((v) => (vq.codonOnly ? cod.test(v.pc.toUpperCase()) : v.pc.toUpperCase() === vq.text.toUpperCase())).forEach((v) => Object.entries(v.cs).forEach(([c, k]) => (agg[c] = (agg[c] || 0) + k)));
  return Object.keys(sm.tot).filter((c) => sm.tot[c] >= 30 && agg[c]).map((c) => ({ c, n: agg[c], tot: sm.tot[c], f: agg[c] / sm.tot[c] })).sort((a, b) => b.f - a.f);
}
function pvClin(r) {
  const parts = [["Inherited (germline)", r.g], ["Oncogenicity", r.o], ["Somatic clinical impact", r.i]].filter(([, o]) => o && o.description).map(([l, o]) => `${l}: ${esc(o.description)}${o.review_status ? " (" + esc(o.review_status) + ")" : ""}`);
  return `<p><b>${esc(r.title)}</b><br>${parts.join("<br>") || "No classification listed"}</p>`;
}
function pdfVar() {
  const msg = (t) => { const e = $("#pmsg"); if (e) e.textContent = t; };
  const g = S.g, vq = S.vq; if (!g || !vq) return;
  if (S.sm === undefined || S.vv === undefined || S.vc === undefined) { msg("Still loading. Try again in a moment."); return; }
  const rx = S.ct ? CTYPES[S.ct] : null, title = `${g.symbol} ${vq.text}`, na = (what) => `<p>${what} was unavailable when this summary was created.</p>`;
  const cohort = S.sm ? repFreq(S.sm, vq) : "Unavailable", agg = varAgg(S.sm, vq), top = agg && agg.length ? "Most common in " + agg.slice(0, 3).map((x) => `${esc(x.c)} ${(x.f * 100).toFixed(1)}%`).join(", ") : "";
  const rows = S.vv ? S.vv.rows.map((r) => ({ ...r, hit: rx ? rx.test(r.dis) : false })).sort((a, b) => (b.hit - a.hit) || a.l.localeCompare(b.l) || (a.match === "exact" ? -1 : 1) - (b.match === "exact" ? -1 : 1)) : [], k = rows.filter((r) => r.hit).length;
  const clinKey = S.vc && S.vc.rows.length ? (() => { const r = S.vc.rows.find((x) => x.o && x.o.description) || S.vc.rows[0]; return r.o && r.o.description ? `${esc(r.o.description)} (oncogenicity)` : r.g && r.g.description ? `${esc(r.g.description)} (germline)` : "No classification listed"; })() : S.vc ? (S.vc.na ? "Not available for this variant type" : "No record found") : "Unavailable";
  const ev = S.vv === null ? na("Treatment evidence") : !rows.length ? "<p>CIViC lists no level A, B or C therapy evidence for this variant.</p>" : `<table><thead><tr><th>Level</th><th>Therapy</th><th>Effect</th><th>Cancer type</th><th>Applies to</th></tr></thead><tbody>${rows.slice(0, 15).map((r) => `<tr${r.hit ? ' class="hit"' : ""}><td>${pvLv(r.l)}</td><td>${esc(r.th)}</td><td>${esc(sig(r.sig))}${r.dir === "SUPPORTS" ? "" : " (evidence does not support)"}</td><td>${esc(r.dis)}</td><td>${r.match === "exact" ? "This variant" : "Same codon (" + esc(r.v.split(" OR ")[0].replace(/^\S+\s/, "")) + ")"}</td></tr>`).join("")}</tbody></table>${rows.length > 15 ? `<p class="fine">Showing the strongest 15 of ${rows.length} evidence items. The app lists them all.</p>` : ""}`;
  const html = `${pvHead("Variant summary")}<h1>${esc(title)}</h1><p class="sub">${esc(g.name || "")}. Cancer type: ${esc(S.ct || "any")}.</p>
<div class="kf"><div><b>${esc(cohort)}</b>Tumors with this variant in the MSK-IMPACT cohort${top ? "<br>" + top : ""}</div><div><b>${clinKey}</b>ClinVar classification</div><div><b>${S.vv ? rows.length : "–"}</b>Therapy evidence items (levels A to C)${rx && S.vv ? "<br>" + k + " in the selected cancer type" : ""}</div></div>
<h2>Treatment evidence</h2>${ev}<h2>ClinVar records</h2>${S.vc === null ? na("ClinVar") : S.vc.na ? "<p>The ClinVar lookup works for single amino acid changes.</p>" : S.vc.rows.length ? S.vc.rows.slice(0, 2).map(pvClin).join("") : "<p>No ClinVar record was found.</p>"}
${pvFoot("CIViC (treatment evidence), NCBI ClinVar (classification), MSK-IMPACT cohort on cBioPortal (frequency)")}`;
  if (printView(html, title + " summary")) msg("Print window opened. Choose Save as PDF.");
}
function pdfRep() {
  const msg = (t) => { const e = $("#rmsg"); if (e) e.textContent = t; };
  if (REP.running) { msg("Still annotating. Try again when it finishes."); return; }
  const res = repRows(); if (!res.length) { msg("Nothing to save yet. Annotate a report first."); return; }
  const ct = REP.ct, c = (f) => res.filter(f).length, li = (a) => `<ul>${a.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
  const body = res.map((r) => `<tr><td><b>${esc(r.gene)}</b> ${esc(r.variant)}</td><td><span class="lv" style="background:${RCOL(r.rank)}">${esc(r.status)}</span>${r.note ? `<br>${esc(r.note)}` : ""}</td><td>${esc(r.ther || "–")}</td><td>${esc(r.cohort)}</td><td>${esc(r.clin)}</td></tr>`).join("");
  const html = `${pvHead("Report annotation")}<h1>${res.length} annotated variant${res.length === 1 ? "" : "s"}</h1><p class="sub">Cancer type: ${esc(ct || "any")}.</p>
<div class="kf"><div><b>${c((r) => r.rank <= 1)}</b>Level A or B evidence${ct ? " in " + esc(ct) : ""}</div><div><b>${ct ? c((r) => r.rank >= 3 && r.rank <= 5) : c((r) => r.rank === 2)}</b>${ct ? "Evidence only in other cancer types" : "Level C evidence only"}</div><div><b>${c((r) => r.rank === 6)}</b>No evidence found</div><div><b>${c((r) => r.rank >= 7)}</b>Could not be looked up</div></div>
<h2>Annotated variants</h2><table><thead><tr><th>Variant</th><th>Evidence status</th><th>Therapies in evidence</th><th>In MSK-IMPACT cohort</th><th>ClinVar</th></tr></thead><tbody>${body}</tbody></table><p class="fine">Rows are ordered by the strength of CIViC treatment evidence. Evidence includes resistance and unsupported findings, which are labeled in the therapies column. “No evidence found” does not mean a variant has no effect.</p>
${REP.bad.length ? `<h2>Lines that could not be read (${REP.bad.length})</h2>${li(REP.bad)}` : ""}${REP.skip.length ? `<h2>Fusion or rearrangement lines, not annotated (${REP.skip.length})</h2>${li(REP.skip)}` : ""}${REP.over.length ? `<h2>Not annotated, over the ${REPMAX}-variant limit (${REP.over.length})</h2>${li(REP.over.map((x) => x.gene + " " + x.variant))}` : ""}
${pvFoot("CIViC (treatment evidence), NCBI ClinVar (classification), MSK-IMPACT cohort on cBioPortal (frequency)")}`;
  if (printView(html, "variant report")) msg("Print window opened. Choose Save as PDF.");
}
function somTab(sm) {
  const g = S.g, cbl = '<p class="mut"><a href="https://www.cbioportal.org/study/summary?id=msk_impact_2017" target="_blank" rel="noopener">Open this cohort on cBioPortal</a></p>';
  if (sm.none) return `<div class="card"><h3>Somatic (cancer) mutations</h3><p>No somatic mutations were found for ${esc(g.symbol)} in the MSK-IMPACT cohort. That test covers about 470 cancer genes, so genes outside it have no data here.</p>${cbl}</div>${fusCard()}`;
  const mx = sm.cancers[0] ? sm.cancers[0].f : 1, tm = Object.entries(sm.types).sort((a, b) => b[1] - a[1]).slice(0, 8), tx = tm[0][1];
  const lg = [["var(--ac)", "Missense"], ["var(--P)", "Truncating (nonsense, frameshift, splice)"], ["var(--V)", "In-frame and other"]];
  return `<div class="stats"><div><b>${sm.total.toLocaleString()}</b><span>Tumors profiled</span></div><div><b>${sm.pct}%</b><span>Tumors with a ${esc(g.symbol)} mutation</span></div><div><b>${sm.vars.length.toLocaleString()}</b><span>Distinct protein changes</span></div><div><b>${esc(sm.vars[0] ? sm.vars[0].pc : "–")}</b><span>Most frequent change${sm.vars[0] ? " (" + sm.vars[0].n + " tumors)" : ""}</span></div></div>
 <div class="two"><div class="card"><h3>Mutation types</h3>${tm.map(([k, v]) => `<div class="bar"><span>${esc(k)}</span><span><u style="width:${(v / tx) * 100}%"></u></span><span>${v}</span></div>`).join("")}</div><div class="card"><h3>Mutation frequency by cancer type</h3>${sm.cancers.map((x) => `<div class="bar" title="${x.n} of ${x.tot} tumors"><span>${esc(x.c)}</span><span><u style="width:${(x.f / mx) * 100}%"></u></span><span>${(x.f * 100).toFixed(1)}%</span></div>`).join("") || '<p class="mut">Not enough tumors per cancer type.</p>'}</div></div>
 <div class="card"><h3>Hotspots along the protein</h3>${slolli(sm.vars)}<div class="key" style="display:flex;gap:16px;flex-wrap:wrap">${lg.map(([c, t]) => `<div><i style="background:${c}"></i>${t}</div>`).join("")}</div><p class="mut" style="margin-top:8px">Taller, larger dots mean more tumors carry a mutation at that position. The three most common changes are labeled.</p></div>
 <div class="card"><h3>Most frequent somatic changes</h3><div class="tw"><table><thead><tr><th>Protein change</th><th>Tumors</th><th>Share of mutated tumors</th><th>Type</th><th>Most common cancer type</th></tr></thead><tbody>${sm.vars.slice(0, 25).map((v) => `<tr><td><b>${esc(v.pc)}</b></td><td>${v.n}</td><td>${((v.n / sm.mutated) * 100).toFixed(1)}%</td><td>${esc(v.t)}</td><td>${esc(v.top)}</td></tr>`).join("")}</tbody></table></div></div>
 ${fusCard()}<p class="mut">Source: the MSK-IMPACT clinical sequencing cohort (${sm.total.toLocaleString()} tumors) on cBioPortal. These are somatic mutations found in tumors, not inherited ones. Frequencies describe this cohort, not the general population or other cohorts. ${cbl.replace("<p class=\"mut\">", "<span>").replace("</p>", "</span>")}</p>`;
}
function run(k, f) { const me = S; f().then((v) => { if (S === me) S[k] = v; }).catch(() => { if (S === me) S[k] = null; }).finally(() => { if (S === me) render(); }); }
async function load(sym, variant) {
  sym = (sym || "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, ""); if (!sym) return;
  $("#q").value = sym + (variant ? " " + variant : ""); history.replaceState(null, "", "#" + sym + (variant ? " " + variant : "")); $("#home").hidden = true; $("#rep").hidden = true; $("#res").hidden = false; window.scrollTo(0, 0);
  const me = (S = { sym, vq: variant ? normVar(variant) : null, ct: "" }); $("#hd").innerHTML = sk(1); buildTabs();
  let g, alt = [];
  try {
    const f = "symbol,name,summary,entrezgene,alias,genomic_pos,type_of_gene,map_location,ensembl.gene,HGNC,MIM";
    const d = await J(`https://mygene.info/v3/query?q=${enc("symbol:" + sym)}&species=human&size=1&fields=${f}`); g = d.hits && d.hits[0];
    if (!g) { const d2 = await J(`https://mygene.info/v3/query?q=${enc(sym)}&species=human&size=5&fields=symbol,name`); alt = (d2.hits || []).filter((h) => h.symbol); }
  } catch (e) { if (S === me) { $("#hd").innerHTML = ""; $("#panels").innerHTML = fail("We couldn’t reach the gene database. Check your internet connection and search again."); } return; }
  if (S !== me) return;
  if (!g) { $("#hd").innerHTML = ""; $("#panels").innerHTML = fail(`No human gene found for “${esc(sym)}”. Use the official gene symbol, such as TP53.${alt.length ? "<br>Did you mean: " + alt.map((h) => `<button class="chip" data-g="${esc(h.symbol)}">${esc(h.symbol)}</button>`).join("") : ""}`); return; }
  S.g = g; S.ens = [].concat(g.ensembl || [])[0]?.gene; head(); render();
  run("cv", () => clinvar(sym)); run("dis", () => (S.ens ? diseases(S.ens) : Promise.reject())); run("rx", () => (S.ens ? drugs(S.ens) : Promise.reject())); run("tr", () => trials(sym)); run("lit", () => lit(sym)); run("sm", () => somatic(S.g.entrezgene)); run("fu", () => fusions(S.g.entrezgene));
  if (S.vq) { run("vv", () => civicVariant(sym, S.vq)); run("vc", () => clinvarVariant(sym, S.vq)); } run("cvc", () => civic(sym));
}
function head() { const g = S.g, gp = [].concat(g.genomic_pos || [])[0]; $("#hd").innerHTML = `<div class="gh"><h2>${esc(g.symbol)}</h2><div><p>${esc(g.name)}</p>${g.type_of_gene ? `<span class="chip">${esc(g.type_of_gene)}</span>` : ""}${g.map_location ? `<span class="chip">Cytoband ${esc(g.map_location)}</span>` : ""}${gp ? `<span class="chip">Chromosome ${esc(gp.chr)}</span>` : ""}</div></div>`; }
function buildTabs() { $("#tabs").innerHTML = tabs().map(([k, n], i) => `<button role="tab" aria-selected="${i == 0}" data-t="${k}">${n}</button>`).join(""); $("#panels").innerHTML = tabs().map(([k], i) => `<div id="p-${k}" role="tabpanel" ${i ? "hidden" : ""}></div>`).join(""); }
const P = (k, h) => { const e = $("#p-" + k); if (e) e.innerHTML = h; };
const ST = (v, msg, f) => (v === undefined ? sk(2) : v === null ? fail(msg) : f(v));
const safe = (k, f) => { try { P(k, f()); } catch (e) { P(k, fail("Something went wrong while showing this section. Try searching again.")); } };

function render() {
  if (!S.g) return; const g = S.g, cvMsg = "ClinVar data couldn’t be loaded. Search again in a moment.";
  safe("dash", () => ST(S.cv, cvMsg, dash)); safe("gene", () => gene(g));
  safe("mut", () => ST(S.cv, cvMsg, mut)); if (S.cv) mutRows();
  safe("som", () => ST(S.sm, "Somatic data couldn’t be loaded from cBioPortal. Search again in a moment.", somTab));
  safe("dis", () => ST(S.dis, "Disease associations couldn’t be loaded from Open Targets.", (d) => `<div class="card"><h3>Diseases linked to ${esc(g.symbol)} (${d.count} found, strongest first)</h3>${d.rows.map((r) => `<div class="bar" style="grid-template-columns:minmax(0,1fr) 120px 40px"><a href="https://platform.opentargets.org/evidence/${S.ens}/${r.disease.id}" target="_blank" rel="noopener">${esc(r.disease.name)}</a><span><u style="width:${Math.round(r.score * 100)}%"></u></span><span>${r.score.toFixed(2)}</span></div>`).join("") || '<p class="mut">No disease associations found.</p>'}<p class="mut">The score runs from 0 to 1 and combines genetic, literature and drug evidence.</p></div>`));
  if (S.vq) safe("var", varTab);
  safe("tx", () => tx(g));
  safe("lit", () => ST(S.lit, "Literature couldn’t be loaded from Europe PMC.", (r) => `<div class="card"><h3>Latest papers on ${esc(g.symbol)} mutations</h3>${r.map((a) => `<p><a href="https://europepmc.org/article/${esc(a.source || "MED")}/${esc(a.id)}" target="_blank" rel="noopener"><b>${esc(a.title)}</b></a><br><span class="mut">${esc(a.authorString || "")} · ${esc(a.journalTitle || "")} ${esc(a.pubYear || "")}</span></p>`).join("") || '<p class="mut">No papers found.</p>'}</div>`));
}
function ring(cnt) {
  const t = Object.values(cnt).reduce((a, b) => a + b, 0); if (!t) return '<p class="mut">No classified variants.</p>'; let a = 0;
  const g = Object.keys(N).map((k) => { const s = a; a += (cnt[k] / t) * 100; return `var(--${k}) ${s}% ${a}%`; }).join(",");
  return `<div class="donut"><div class="ring" style="background:conic-gradient(${g})" role="img" aria-label="Classification breakdown"></div><div class="key">${Object.keys(N).map((k) => `<div><i style="background:var(--${k})"></i>${N[k]}: <b>${cnt[k].toLocaleString()}</b></div>`).join("")}</div></div>`;
}
function bars(rows) { const m = {}; rows.forEach((r) => (m[r.type] = (m[r.type] || 0) + 1)); const e = Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 8), mx = e[0] ? e[0][1] : 1; return e.map(([k, v]) => `<div class="bar"><span>${esc(k)}</span><span><u style="width:${(v / mx) * 100}%"></u></span><span>${v}</span></div>`).join("") || '<p class="mut">No variants to chart.</p>'; }
function lolli(rows) {
  const pts = {}; rows.forEach((r) => { if (r.pos) { const o = (pts[r.pos] = pts[r.pos] || { n: 0, c: "LP" }); o.n++; if (r.cls === "P") o.c = "P"; } });
  const ks = Object.keys(pts).map(Number); if (!ks.length) return '<p class="mut">No protein positions available for these variants.</p>';
  const mx = Math.max(...ks) * 1.04, W = 720, H = 170, L = 14, B = 30, sx = (p) => (L + (p / mx) * (W - 2 * L)).toFixed(1);
  let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Pathogenic variants along the protein"><line x1="${L}" x2="${W - L}" y1="${H - B}" y2="${H - B}" stroke="#d0e1dc" stroke-width="4"/>`;
  ks.forEach((p) => { const o = pts[p], h = 14 + Math.min(o.n, 6) * 16, x = sx(p); s += `<g><title>Amino acid ${p}: ${o.n} variant${o.n > 1 ? "s" : ""}</title><line x1="${x}" x2="${x}" y1="${H - B}" y2="${H - B - h}" stroke="#51676e"/><circle cx="${x}" cy="${H - B - h}" r="${4 + Math.min(o.n, 6)}" fill="var(--${o.c})" fill-opacity=".85"/></g>`; });
  return s + `<text x="${L}" y="${H - 8}" fill="#51676e" font-size="11">1</text><text x="${W - L}" y="${H - 8}" fill="#51676e" font-size="11" text-anchor="end">${Math.round(mx)} amino acids</text></svg>`;
}
function dash(cv) {
  const p = cv.cnt.P + cv.cnt.LP, d = S.dis, t = S.tr;
  return `<div class="stats"><div><b>${cv.total.toLocaleString()}</b><span>ClinVar variants</span></div><div><b>${p.toLocaleString()}</b><span>Pathogenic or likely pathogenic</span></div><div><b>${cv.cnt.V.toLocaleString()}</b><span>Uncertain significance</span></div><div><b>${d ? d.count : "…"}</b><span>Linked diseases</span></div><div><b>${t ? t.n : "…"}</b><span>Recruiting trials</span></div><div><b>${S.sm ? (S.sm.none ? "–" : S.sm.pct + "%") : "…"}</b><span>Tumors with somatic mutation</span></div><div><b>${S.fu ? (S.fu.none ? "–" : S.fu.pct + "%") : "…"}</b><span>Tumors with a rearrangement</span></div></div>
 <div class="two"><div class="card"><h3>Variant classification</h3>${ring(cv.cnt)}</div><div class="card"><h3>Inherited mutation types (pathogenic sample)</h3>${bars(cv.rows)}</div></div>
 <div class="card"><h3>Where inherited pathogenic variants fall along the protein</h3>${lolli(cv.rows)}<p class="mut">Each dot is an amino acid position. Larger dots mean more variants there. Based on the first ${cv.rows.length} pathogenic or likely pathogenic ClinVar records.</p></div>`;
}
function gene(g) {
  const gp = [].concat(g.genomic_pos || [])[0], al = [].concat(g.alias || []);
  return `<div class="card"><h3>Summary</h3><p>${esc(g.summary || "No summary is available for this gene.")}</p></div><div class="card"><h3>Gene details</h3><dl class="dl"><dt>Official name</dt><dd>${esc(g.name)}</dd><dt>Gene type</dt><dd>${esc(g.type_of_gene || "–")}</dd><dt>Cytoband</dt><dd>${esc(g.map_location || "–")}</dd><dt>Genome position</dt><dd>${gp ? `chr${esc(gp.chr)}:${(+gp.start).toLocaleString()}–${(+gp.end).toLocaleString()} (GRCh38)` : "–"}</dd><dt>Aliases</dt><dd>${al.map((a) => `<span class="chip">${esc(a)}</span>`).join("") || "–"}</dd><dt>NCBI Gene</dt><dd>${g.entrezgene ? `<a href="https://www.ncbi.nlm.nih.gov/gene/${esc(g.entrezgene)}" target="_blank" rel="noopener">${esc(g.entrezgene)}</a>` : "–"}</dd><dt>Ensembl</dt><dd>${S.ens ? `<a href="https://www.ensembl.org/Homo_sapiens/Gene/Summary?g=${S.ens}" target="_blank" rel="noopener">${S.ens}</a>` : "–"}</dd><dt>HGNC</dt><dd>${esc(g.HGNC || "–")}</dd><dt>OMIM</dt><dd>${g.MIM ? `<a href="https://omim.org/entry/${esc(g.MIM)}" target="_blank" rel="noopener">${esc(g.MIM)}</a>` : "–"}</dd></dl></div>`;
}
function mut(cv) {
  const ty = [...new Set(cv.rows.map((r) => r.type))].sort();
  return `<div class="card"><h3>Inherited (germline) variants: pathogenic and likely pathogenic</h3><p class="mut">These variants are present in a person’s inherited DNA. Mutations that arise in tumors are in the Somatic (cancer) tab.</p><div class="tools"><input id="mq" placeholder="Filter by variant, protein change or condition" aria-label="Filter variants" style="flex:1;min-width:220px"><select id="mt" aria-label="Mutation type"><option value="">All mutation types</option>${ty.map((t) => `<option>${esc(t)}</option>`).join("")}</select></div><div class="tw"><table><thead><tr><th>Variant</th><th>Protein change</th><th>Mutation type</th><th>Classification</th><th>Review</th><th>Conditions</th></tr></thead><tbody id="mb"></tbody></table></div><p class="mut" id="mn"></p></div>`;
}
function mutRows() {
  const b = $("#mb"); if (!b || !S.cv) return; const q = (($("#mq") || {}).value || "").toLowerCase(), t = ($("#mt") || {}).value || "";
  const r = S.cv.rows.filter((x) => (!t || x.type === t) && (!q || (x.name + x.prot + x.dis.join(" ")).toLowerCase().includes(q)));
  b.innerHTML = r.map((x) => `<tr><td><a href="https://www.ncbi.nlm.nih.gov/clinvar/variation/${x.id}/" target="_blank" rel="noopener">${esc(x.name)}</a></td><td>${esc(x.prot || "–")}</td><td>${esc(x.type)}</td><td>${chip(x.cls)}</td><td>${star(x.rev)}</td><td>${esc(x.dis.slice(0, 2).join("; ") || "Not provided")}</td></tr>`).join("") || '<tr><td colspan="6" class="mut">No variants match your filter.</td></tr>';
  $("#mn").textContent = `Showing ${r.length} of ${S.cv.rows.length} loaded variants. ClinVar holds ${S.cv.total.toLocaleString()} records for this gene in total.`;
}
function tx(g) {
  const h = g.HGNC ? `https://search.clinicalgenome.org/kb/genes/HGNC:${g.HGNC}` : "https://search.clinicalgenome.org/";
  const dr = ST(S.rx, "Drug data couldn’t be loaded from Open Targets.", (d) => {
    const m = new Map(); (d.rows || []).forEach((r) => { if (r.drug && !m.has(r.drug.id)) m.set(r.drug.id, r); });
    const l = [...m.values()].sort((a, b) => rank(b.maxClinicalStage) - rank(a.maxClinicalStage)).slice(0, 25);
    return l.length ? `<div class="tw"><table><thead><tr><th>Drug</th><th>Condition</th><th>Highest stage</th></tr></thead><tbody>${l.map((r) => `<tr><td><a href="https://platform.opentargets.org/drug/${esc(r.drug.id)}" target="_blank" rel="noopener">${esc(r.drug.name)}</a></td><td>${esc((r.diseases || []).map((x) => x && x.disease && x.disease.name).filter(Boolean).slice(0, 2).join("; ") || "–")}</td><td>${esc(stage(r.maxClinicalStage))}</td></tr>`).join("")}</tbody></table></div><p class="mut">${d.count} drugs or clinical candidates found; showing the most advanced.</p>` : `<p>No drugs in Open Targets act directly on ${esc(g.symbol)}. For many genes, such as BRCA1, treatment targets a related pathway instead, so check the clinical guidelines below.</p>`;
  });
  const tr = ST(S.tr, "Clinical trials couldn’t be loaded from ClinicalTrials.gov.", (t) => `<p>${t.n} recruiting trials mention ${esc(g.symbol)}.</p>${t.rows.map((x) => `<p><a href="https://clinicaltrials.gov/study/${esc(x.id)}" target="_blank" rel="noopener"><b>${esc(x.t)}</b></a><br><span class="mut">${esc(x.id)}${x.ph ? " · " + esc(x.ph) : ""}</span></p>`).join("")}`);
  const L = [["NCCN guidelines", "Cancer treatment guidelines (free account)", "https://www.nccn.org/guidelines"], ["ESMO guidelines", "European oncology guidelines", "https://www.esmo.org/guidelines"], ["ASCO guidelines", "Clinical practice guidelines", "https://www.asco.org/practice-patients/guidelines"], ["ClinGen", "Gene-disease validity and curation", h], ["OncoKB", `Cancer variant levels for ${g.symbol}`, `https://www.oncokb.org/gene/${esc(g.symbol)}`], ["CPIC", "Gene-based drug dosing guidelines", "https://cpicpgx.org/genes-drugs/"]];
  return `<div class="card"><h3>Drugs that act on ${esc(g.symbol)}</h3>${dr}</div><div class="card"><h3>Recruiting clinical trials</h3>${tr}</div>${civicCard(g)}<div class="card"><h3>Official treatment guidelines</h3><p class="mut">Guideline text belongs to each organization, so GeneLens links to the source. Check the current version before any clinical use.</p><div class="links">${L.map((l) => `<a href="${l[2]}" target="_blank" rel="noopener">${l[0]}<small>${l[1]}</small></a>`).join("")}</div></div>`;
}
export function init() {
  const root = $(".gl"); if (!root || root.dataset.ready) return; root.dataset.ready = "1";
  $("#f").onsubmit = (e) => { e.preventDefault(); go($("#q").value); };
  $("#fh").onsubmit = (e) => { e.preventDefault(); go($("#qh").value); };
  $("#logo").onclick = (e) => { e.preventDefault(); S = {}; history.replaceState(null, "", "#"); $("#home").hidden = false; $("#res").hidden = true; $("#rep").hidden = true; $("#q").value = ""; };
  root.addEventListener("click", (e) => {
    const ac = e.target.closest("[data-act]"); if (ac) { repAct(ac.dataset.act); return; }
    const q = e.target.closest("[data-q]"); if (q) { go(q.dataset.q); return; }
    const b = e.target.closest("[data-g]"); if (b) { load(b.dataset.g); return; }
    const t = e.target.closest("[data-t]"); if (!t) return;
    document.querySelectorAll("#tabs button").forEach((x) => x.setAttribute("aria-selected", x.dataset.t == t.dataset.t));
    tabs().forEach(([k]) => { const p = $("#p-" + k); if (p) p.hidden = k != t.dataset.t; });
  });
  root.addEventListener("input", (e) => { if (e.target.id === "mq") mutRows(); });
  root.addEventListener("change", (e) => { if (e.target.id === "mt") mutRows(); if (e.target.id === "ct") { S.ct = e.target.value; safe("var", varTab); } });
  $("#rct").innerHTML = '<option value="">Any cancer type</option>' + Object.keys(CTYPES).map((k) => `<option>${k}</option>`).join("");
  $("#repBtn").onclick = openReport; $("#repBtn2").onclick = openReport; $("#rgo").onclick = runReport;
  $("#rex").onclick = () => { $("#rt").value = "BRAF V600E\nEGFR L858R\nKRAS G12C\nTP53 R175H\nPIK3CA E545K"; };
  $("#rclr").onclick = () => { $("#rt").value = ""; $("#rout").innerHTML = ""; REP.id++; };
  $("#dt").textContent = new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
  if (location.hash === "#report") openReport(); else if (location.hash.length > 1) go(decodeURIComponent(location.hash.slice(1)));
}
