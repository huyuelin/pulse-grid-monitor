(() => {
  const LS_KEY = "pulse_grid_aes_key_v1";
  const $ = (id) => document.getElementById(id);

  function b64UrlToBytes(str) {
    const clean = str.trim().replace(/-/g, "+").replace(/_/g, "/");
    const pad = clean.length % 4 === 0 ? "" : "=".repeat(4 - (clean.length % 4));
    const bin = atob(clean + pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function b64ToBytes(str) {
    const bin = atob(str);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function extractKeyFromHash() {
    const h = (window.location.hash || "").replace(/^#/, "");
    if (!h) return "";
    const params = new URLSearchParams(h);
    return (params.get("k") || "").trim();
  }

  function getSavedKey() {
    const fromHash = extractKeyFromHash();
    if (fromHash) {
      try { localStorage.setItem(LS_KEY, fromHash); } catch (_) {}
      return fromHash;
    }
    try { return (localStorage.getItem(LS_KEY) || "").trim(); } catch (_) { return ""; }
  }

  async function decryptTelemetry(keyStr) {
    const rawKey = b64UrlToBytes(keyStr);
    if (rawKey.length !== 32) throw new Error("密钥长度无效（需 256-bit Base64URL 密钥）");
    const resp = await fetch(`./data/telemetry.enc.json?t=${Date.now()}`, { cache: "no-store" });
    if (!resp.ok) throw new Error(`拉取数据失败 (HTTP ${resp.status})`);
    const env = await resp.json();
    const iv = b64ToBytes(env.iv);
    const ct = b64ToBytes(env.ct);
    const cryptoKey = await window.crypto.subtle.importKey("raw", rawKey, { name: "AES-GCM" }, false, ["decrypt"]);
    const plainBuf = await window.crypto.subtle.decrypt({ name: "AES-GCM", iv }, cryptoKey, ct);
    const text = new TextDecoder().decode(plainBuf);
    return JSON.parse(text);
  }

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function pillClass(level) {
    if (level === "green") return "pill pill-green";
    if (level === "cyan") return "pill pill-cyan";
    if (level === "amber") return "pill pill-amber";
    if (level === "red") return "pill pill-red";
    return "pill pill-muted";
  }

  function barColor(pct, mode = "util") {
    if (mode === "colleague") return "#f59e0b";
    if (pct >= 75) return "#22c55e";
    if (pct >= 30) return "#38bdf8";
    return "#64748b";
  }

  function renderSparkline(container, values, maxVal, color) {
    if (!values || values.length < 2) {
      container.innerHTML = `<div class="muted" style="padding:12px 0;text-align:center;">历史采样积累中（每 10 分钟新增 1 点）</div>`;
      return;
    }
    const w = 320, h = 48, pad = 4;
    const hi = Math.max(maxVal || 100, ...values, 1);
    const pts = values.map((v, i) => {
      const x = pad + (i / (values.length - 1)) * (w - pad * 2);
      const y = h - pad - (Math.max(0, v) / hi) * (h - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    const areaPts = `${pad},${h - pad} ${pts.join(" ")} ${w - pad},${h - pad}`;
    container.innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
        <polygon points="${areaPts}" fill="${color}" fill-opacity="0.14" />
        <polyline points="${pts.join(" ")}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
      </svg>`;
  }

  function render(d) {
    $("lock-screen").classList.add("hidden");
    $("app").classList.remove("hidden");

    // Freshness
    const ageMin = Math.max(0, Math.round((Date.now() - Date.parse(d.generated_at)) / 60000));
    const freshEl = $("freshness-pill");
    if (ageMin <= 20) {
      freshEl.className = "pill pill-green";
      freshEl.textContent = ageMin <= 1 ? "刚刚同步" : `${ageMin} 分钟前同步`;
    } else if (ageMin <= 60) {
      freshEl.className = "pill pill-amber";
      freshEl.textContent = `${ageMin} 分钟前同步`;
    } else {
      freshEl.className = "pill pill-red";
      freshEl.textContent = `已延迟 ${ageMin} 分钟`;
    }
    $("sync-meta").textContent = `快照时间: ${d.generated_at_bjt || d.generated_at} · 架构 v${d.schema_version || 1}`;

    // Hero
    const hero = d.hero || {};
    const sat = Math.min(100, Math.max(0, Number(hero.saturation_pct || 0)));
    const circ = 314.16;
    const ring = $("hero-ring");
    ring.style.strokeDashoffset = (circ * (1 - sat / 100)).toFixed(2);
    ring.style.stroke = sat >= 65 ? "#22c55e" : (sat >= 25 ? "#38bdf8" : "#f59e0b");
    $("hero-pct").textContent = `${sat}%`;
    $("hero-verdict").textContent = hero.verdict || "--";
    $("hero-stats").innerHTML = [
      { k: "本人活跃在跑卡", v: `${hero.my_active_gpus ?? 0} / ${hero.my_ready_capacity ?? 0}` },
      { k: "T10 今日完单", v: `${d.t10?.done_today ?? 0} 次` },
      { k: "Colab 剩余 CU", v: `${Number(d.colab?.balance_cu ?? 0).toFixed(0)} CU` },
    ].map((x) => `<div class="mini-stat"><div class="k">${esc(x.k)}</div><div class="v">${esc(x.v)}</div></div>`).join("");
    $("safety-banner").textContent = hero.safety_line || "✅ 全池零同事冲突 · 零 OOM · 零敏感信息明文";

    // Section 1: T10
    const t10 = d.t10 || {};
    $("t10-sub").textContent = `监控在线 ${t10.online_nodes ?? 0}/${t10.monitored_nodes ?? 19} 节点 · 集群均利用 ${t10.fleet_avg_util_pct ?? 0}% · 零重叠三池`;
    $("t10-badge").className = pillClass(t10.status_level || "cyan");
    $("t10-badge").textContent = t10.status_label || "--";
    const tiers = t10.tiers || [];
    $("t10-tiers").innerHTML = tiers.map((tr) => `
      <div class="tier-box">
        <div class="tier-top">
          <span class="tier-name">${esc(tr.name)}</span>
          <span class="${pillClass(tr.level)}">${esc(tr.tag)}</span>
        </div>
        <div class="tier-big">${esc(tr.headline)}</div>
        <div class="muted">${esc(tr.detail)}</div>
        <div class="bar-track"><div class="bar-fill" style="width:${Math.min(100, tr.util_pct || 0)}%;background:${barColor(tr.util_pct || 0)}"></div></div>
      </div>`).join("");
    $("t10-metrics").innerHTML = [
      { k: "即时可用(A+B)", v: `${t10.instant_ready_cards ?? 0} 张` },
      { k: "K8S 安全可扩", v: `${t10.k8s_budget_text || "--"}` },
      { k: "队列(待/跑)", v: `${t10.queue_pending ?? 0} / ${t10.queue_running ?? 0}` },
      { k: "今日已完成", v: `${t10.done_today ?? 0} 单` },
    ].map((x) => `<div class="kv"><div class="k">${esc(x.k)}</div><div class="v">${esc(x.v)}</div></div>`).join("");
    const hist = d.history || [];
    renderSparkline($("t10-spark"), hist.map((p) => Number(p.t10_my_util || 0)), 100, "#38bdf8");
    $("t10-spark-meta").textContent = `当前本人占用 ${t10.my_busy_cards ?? 0}/${t10.instant_ready_cards ?? 7} 即时卡 · 集群空卡 ${t10.fleet_empty_cards ?? 0}`;
    const rec = t10.recent_done || [];
    $("t10-recent").innerHTML = rec.length
      ? rec.map((r) => `<div class="recent-item"><span class="recent-name">${esc(r.task)}</span><span class="muted">${esc(r.pool)} · ${esc(r.time)}</span></div>`).join("")
      : `<div class="muted" style="font-size:12px;">今日暂无更多已完成分片记录</div>`;

    // Section 2: H200 W3
    const h2 = d.h200 || {};
    $("h200-sub").textContent = `W3 (8×H200 专属闲时池) · 其余 ${h2.p0_locked_nodes ?? 7} 节点永久 P0 保护 · SSH ${h2.ssh_ok_nodes ?? 0}/${h2.total_nodes ?? 8}`;
    $("h200-badge").className = pillClass(h2.status_level || "amber");
    $("h200-badge").textContent = h2.status_label || "--";
    const hBanner = $("h200-banner");
    hBanner.className = "notice-bar " + (h2.status_level === "green" ? "notice-green" : (h2.status_level === "amber" ? "notice-amber" : ""));
    hBanner.textContent = h2.banner_text || "--";
    const gpus = h2.w3_gpus || [];
    $("h200-gpus").innerHTML = gpus.map((g) => {
      const memPct = Math.round((Number(g.mem_gb || 0) / Math.max(1, Number(g.mem_tot_gb || 141))) * 100);
      const isCol = g.state === "COL_BUSY";
      const pill = g.state === "MY_RUN" ? ["pill-green", "本人跑"] : (g.state === "IDLE_READY" ? ["pill-cyan", "空闲"] : ["pill-amber", "同事占"]);
      return `
        <div class="gpu-cell">
          <div class="gpu-cell-head"><span>G${g.idx}</span><span class="pill ${pill[0]}">${pill[1]}</span></div>
          <div class="gpu-cell-val">${g.util_pct}% <span class="gpu-cell-sub">算力</span></div>
          <div class="gpu-cell-sub">显存 ${g.mem_gb}G / ${g.mem_tot_gb}G (${memPct}%)</div>
          <div class="bar-track"><div class="bar-fill" style="width:${Math.max(g.util_pct, memPct)}%;background:${barColor(g.util_pct, isCol ? "colleague" : "util")}"></div></div>
        </div>`;
    }).join("");
    $("h200-metrics").innerHTML = [
      { k: "W3 本人活跃", v: `${h2.w3_my_busy ?? 0}/8 卡` },
      { k: "W3 空闲就绪", v: `${h2.w3_idle ?? 0}/8 卡` },
      { k: "W3 均算力", v: `${h2.w3_avg_util_pct ?? 0}%` },
      { k: "Web 鉴权", v: `${h2.web_auth_label || "--"}` },
    ].map((x) => `<div class="kv"><div class="k">${esc(x.k)}</div><div class="v">${esc(x.v)}</div></div>`).join("");
    renderSparkline($("h200-spark"), hist.map((p) => Number(p.w3_util || 0)), 100, "#22c55e");
    $("h200-spark-meta").textContent = `W3 当前均值 ${h2.w3_avg_util_pct ?? 0}% · 显存均值 ${h2.w3_avg_mem_gb ?? 0}G`;

    // Section 3: A800 SLURM
    const a8 = d.a800 || {};
    $("a800-sub").textContent = `集群 64×A800 · Mix 节点 ${a8.mix_nodes ?? "--"} · Alloc ${a8.alloc_nodes ?? "--"}`;
    $("a800-badge").className = pillClass(a8.status_level || "muted");
    $("a800-badge").textContent = a8.status_label || "--";
    $("a800-metrics").innerHTML = [
      { k: "在跑 A800", v: `${a8.running_gpus ?? 0} 卡` },
      { k: "运行作业", v: `${a8.running_jobs ?? 0} 个` },
      { k: "排队 GPU", v: `${a8.pending_gpu_jobs ?? 0} 个` },
      { k: "排队 CPU", v: `${a8.pending_cpu_jobs ?? 0} 个` },
    ].map((x) => `<div class="kv"><div class="k">${esc(x.k)}</div><div class="v">${esc(x.v)}</div></div>`).join("");
    const aj = a8.jobs || [];
    $("a800-jobs").innerHTML = aj.length
      ? aj.map((j) => `<div class="recent-item"><span class="recent-name">${esc(j.label)}</span><span class="${pillClass(j.state === "RUNNING" ? "green" : "amber")}">${esc(j.state)} · ${esc(j.gres)}</span></div>`).join("")
      : `<div class="muted" style="font-size:12px;">当前无排队/在跑 SLURM 作业</div>`;
    renderSparkline($("a800-spark"), hist.map((p) => Number(p.a800_gpus || 0)), 8, "#a78bfa");
    $("a800-spark-meta").textContent = `当前占用 ${a8.running_gpus ?? 0} 张 A800`;

    // Section 4: Colab
    const cb = d.colab || {};
    $("colab-sub").textContent = `熔断器 ${cb.circuit || "--"} · 24h 探测 ${cb.probes_24h || "0/90"}`;
    $("colab-badge").className = pillClass(cb.status_level || "muted");
    $("colab-badge").textContent = cb.status_label || "--";
    $("colab-metrics").innerHTML = [
      { k: "剩余额度", v: `${Number(cb.balance_cu ?? 0).toFixed(1)} CU` },
      { k: "消耗速率", v: `${cb.burn_rate ?? 0} /hr` },
      { k: "队列(待/跑)", v: `${cb.queue_pending ?? 0} / ${cb.queue_running ?? 0}` },
      { k: "守护进程", v: `${cb.daemon_state || "--"}` },
    ].map((x) => `<div class="kv"><div class="k">${esc(x.k)}</div><div class="v">${esc(x.v)}</div></div>`).join("");
    const cw = $("colab-window");
    cw.className = "notice-bar " + (cb.burn_rate > 0 ? "notice-green" : "notice-amber");
    cw.textContent = cb.window_tip || "--";
    renderSparkline($("colab-spark"), hist.map((p) => Number(p.colab_burn || 0)), 10, "#f59e0b");
    $("colab-spark-meta").textContent = `当前 ${cb.burn_rate ?? 0} CU/hr`;

    // Section 5: Asset Hub Health
    const hub = d.hub || {};
    $("hub-sub").textContent = `已纳管 ${hub.total_assets ?? 0} 项资产 · 纯脱敏健康状态`;
    $("hub-badge").className = pillClass(hub.status_level || "green");
    $("hub-badge").textContent = hub.status_label || "健康";
    $("hub-grid").innerHTML = (hub.items || []).map((it) => `
      <div class="health-item">
        <div>
          <div class="lbl">${esc(it.name)}</div>
          <div class="sub">${esc(it.detail)}</div>
        </div>
        <span class="${pillClass(it.level)}">${esc(it.status)}</span>
      </div>`).join("");
  }

  function showLock(errMsg = "") {
    $("app").classList.add("hidden");
    $("lock-screen").classList.remove("hidden");
    const errEl = $("lock-error");
    if (errMsg) {
      errEl.textContent = errMsg;
      errEl.classList.remove("hidden");
    } else {
      errEl.classList.add("hidden");
    }
  }

  async function boot() {
    const key = getSavedKey();
    if (!key) {
      showLock();
      return;
    }
    try {
      const data = await decryptTelemetry(key);
      render(data);
    } catch (e) {
      showLock(`解密或加载失败：${e.message || e}`);
    }
  }

  $("unlock-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const k = $("key-input").value.trim();
    if (!k) return;
    try {
      const data = await decryptTelemetry(k);
      try { localStorage.setItem(LS_KEY, k); } catch (_) {}
      render(data);
    } catch (e) {
      showLock(`密钥不正确或数据损坏：${e.message || e}`);
    }
  });

  $("refresh-btn").addEventListener("click", () => boot());
  $("lock-btn").addEventListener("click", () => {
    try { localStorage.removeItem(LS_KEY); } catch (_) {}
    if (window.location.hash) history.replaceState(null, "", window.location.pathname);
    $("key-input").value = "";
    showLock("已清除本机缓存密钥");
  });

  boot();
})();
