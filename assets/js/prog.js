"use strict";

/* =========================================================
   DNS PROPAGATION CHECKER
   Runs entirely in the browser (works on GitHub Pages).

   Two independent sources are used:
   1) Globalping (free API, https://globalping.io) — real probes in many
      countries. Each probe asks ITS OWN local DNS resolver, so this shows
      what people in that country actually get.
   2) Public DNS-over-HTTPS resolvers queried straight from the browser
      (Google, Cloudflare, Quad9, AliDNS, DNS.SB).
   ========================================================= */

const GLOBALPING_API = "https://api.globalping.io/v1";

const RECORD_TYPES = ["A", "AAAA", "CNAME", "MX", "NS", "TXT", "SOA", "SRV"];

const COUNTRIES = [
    ["US", "United States"], ["CA", "Canada"], ["MX", "Mexico"], ["BR", "Brazil"], ["AR", "Argentina"], ["CL", "Chile"],
    ["GB", "United Kingdom"], ["IE", "Ireland"], ["FR", "France"], ["DE", "Germany"], ["NL", "Netherlands"],
    ["ES", "Spain"], ["IT", "Italy"], ["SE", "Sweden"], ["PL", "Poland"], ["UA", "Ukraine"], ["RU", "Russia"], ["TR", "Türkiye"],
    ["AE", "UAE"], ["IL", "Israel"], ["EG", "Egypt"], ["NG", "Nigeria"], ["ZA", "South Africa"],
    ["IN", "India"], ["PK", "Pakistan"], ["SG", "Singapore"], ["MY", "Malaysia"], ["ID", "Indonesia"],
    ["PH", "Philippines"], ["TH", "Thailand"], ["VN", "Vietnam"], ["HK", "Hong Kong"], ["CN", "China"],
    ["JP", "Japan"], ["KR", "South Korea"], ["AU", "Australia"], ["NZ", "New Zealand"]
];
const COUNTRY_NAMES = Object.fromEntries(COUNTRIES);
const POPULAR = ["US", "GB", "DE", "FR", "BR", "IN", "SG", "JP", "AU", "ZA", "PH", "AE"];
const MAX_PROBES = 50;           // free anonymous limit per measurement
const POLL_EVERY_MS = 1000;      // Globalping allows ~2 requests per second per measurement
const PROBE_DEADLINE_MS = 45000; // stop waiting for slow probes after this long

// Public DNS-over-HTTPS resolvers that return JSON and allow browser requests.
const RESOLVERS = [
    { id: "google",     name: "Google Public DNS", where: "8.8.8.8 · anycast",   url: "https://dns.google/resolve" },
    { id: "cloudflare", name: "Cloudflare DNS",    where: "1.1.1.1 · anycast",   url: "https://cloudflare-dns.com/dns-query" },
    { id: "quad9",      name: "Quad9",             where: "9.9.9.9 · anycast",   url: "https://dns.quad9.net:5053/dns-query" },
    { id: "alidns",     name: "AliDNS",            where: "Alibaba · China",     url: "https://dns.alidns.com/resolve" },
    { id: "dnssb",      name: "DNS.SB",            where: "dns.sb · anycast",    url: "https://doh.dns.sb/dns-query" }
];

const DNS_TYPE_NAMES = { 1: "A", 2: "NS", 5: "CNAME", 6: "SOA", 12: "PTR", 15: "MX", 16: "TXT", 28: "AAAA", 33: "SRV", 46: "RRSIG", 48: "DNSKEY", 65: "HTTPS" };
const RCODES = { 0: "NOERROR", 1: "FORMERR", 2: "SERVFAIL", 3: "NXDOMAIN", 4: "NOTIMP", 5: "REFUSED" };

/* ---------- page elements ---------- */
const $ = id => document.getElementById(id);
const form = $("checkForm");
const hostInput = $("hostInput");
const typeSelect = $("typeSelect");
const expectedInput = $("expectedInput");
const countryGrid = $("countryGrid");
const selectedCount = $("selectedCount");
const resolverSelect = $("resolverSelect");
const perCountrySelect = $("perCountry");
const tokenInput = $("tokenInput");
const formError = $("formError");
const checkBtn = $("checkBtn");
const checkBtnText = $("checkBtnText");

/* ---------- state ---------- */
let runId = 0;        // increases on every check so old checks stop updating the page
let busy = false;
let current = null;   // { host, type, expected[], rows: Map, ... }
let lastParams = null;
let activeFilter = "all";

/* =========================================================
   SMALL HELPERS
   ========================================================= */
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function showFormError(message) {
    formError.textContent = message;
    formError.classList.toggle("hidden", !message);
}

async function fetchWithTimeout(url, options = {}, timeout = 10000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

function readStorage(key) {
    try { return localStorage.getItem(key); } catch { return null; }
}
function writeStorage(key, value) {
    try {
        if (value === null || value === "") localStorage.removeItem(key);
        else localStorage.setItem(key, value);
    } catch { /* storage is optional */ }
}

/* =========================================================
   INPUT
   ========================================================= */
// Accepts a domain, a hostname or a full link and returns just the host name.
// (Sub-domains are kept on purpose: DNS records exist for them too.)
function parseHost(value) {
    let host = String(value || "").trim().toLowerCase();
    if (!host) throw new Error("Please enter a domain name.");

    host = host.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
    host = host.replace(/^\/\//, "");
    host = host.split(/[\/?#]/)[0];
    host = host.split("@").pop();
    host = host.replace(/:\d+$/, "");
    host = host.replace(/\.+$/, "");

    try { host = new URL(`http://${host}`).hostname; }       // also converts international names
    catch { throw new Error("That is not a valid domain name."); }

    if (/^\d+(\.\d+){3}$/.test(host)) throw new Error("Please enter a domain name, not an IP address.");
    if (!host.includes(".")) throw new Error("Please enter a full domain such as example.com.");
    if (host.length > 253) throw new Error("That domain name is too long.");

    const validLabel = /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/;
    if (!host.split(".").every(label => validLabel.test(label))) throw new Error("That is not a valid domain name.");

    return host;
}

function selectedCountries() {
    return [...countryGrid.querySelectorAll("input:checked")].map(input => input.value);
}

function updateSelectedCount() {
    const count = selectedCountries().length;
    selectedCount.textContent = `${count} OF ${COUNTRIES.length} SELECTED`;
    writeStorage("dnsprop.countries", selectedCountries().join(","));
}

function setCountries(codes) {
    const wanted = new Set(codes);
    countryGrid.querySelectorAll("input").forEach(input => { input.checked = wanted.has(input.value); });
    updateSelectedCount();
}

/* =========================================================
   COMPARING ANSWERS
   ========================================================= */
// Makes values from different sources comparable (case, trailing dots, quotes).
function normValue(type, raw) {
    let text = String(raw ?? "").trim();
    if (type === "TXT") return text.replace(/"\s+"/g, "").replace(/^"|"$/g, "");
    return text.toLowerCase().replace(/\s+/g, " ").replace(/\.(?=\s|$)/g, "");
}

function displayValue(type, raw) {
    const text = String(raw ?? "").trim();
    return type === "TXT" ? text.replace(/"\s+"/g, "").replace(/^"|"$/g, "") : text;
}

function makeAnswer(recordType, ttl, raw, requestedType) {
    return {
        type: recordType,
        ttl: Number.isFinite(Number(ttl)) ? Number(ttl) : null,
        value: displayValue(requestedType, raw),
        norm: normValue(requestedType, raw)
    };
}

// Only records of the requested type are compared (CNAME hops on the way are just shown).
function comparable(row, type) {
    const same = row.answers.filter(answer => answer.type === type);
    return (same.length ? same : row.answers).map(answer => answer.norm).sort();
}

function matchesExpected(value, wanted, type) {
    if (value === wanted) return true;
    if (type === "MX" || type === "SRV") return value.endsWith(` ${wanted}`);
    if (type === "TXT") return value.includes(wanted);
    return false;
}

function parseExpected(text, type) {
    return String(text || "")
        .split(/[,\n]+/)
        .map(part => normValue(type, part))
        .filter(Boolean);
}

function classify(row, context) {
    if (row.status === "pending") return "pending";
    if (row.status === "fail") return "fail";
    if (row.status === "empty") return "empty";

    const values = comparable(row, context.type);

    if (context.expected.length) {
        return context.expected.every(wanted => values.some(value => matchesExpected(value, wanted, context.type)))
            ? "match" : "diff";
    }
    return values.join("\n") === context.consensus ? "match" : "diff";
}

function findConsensus(rows, type) {
    const counts = new Map();
    for (const row of rows) {
        if (row.status !== "ok") continue;
        const key = comparable(row, type).join("\n");
        counts.set(key, (counts.get(key) || 0) + 1);
    }
    let best = null, bestCount = 0;
    for (const [key, count] of counts) {
        if (count > bestCount) { best = key; bestCount = count; }
    }
    return best;
}

/* =========================================================
   SOURCE 1 — GLOBALPING (probes in different countries)
   ========================================================= */
async function globalping(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    const token = tokenInput.value.trim();
    if (token) headers.Authorization = `Bearer ${token}`;

    const response = await fetchWithTimeout(`${GLOBALPING_API}${path}`, { ...options, headers, cache: "no-store" }, 15000);

    let data = null;
    try { data = await response.json(); } catch { /* no body */ }

    if (!response.ok) {
        const error = new Error(data?.error?.message || `Globalping returned HTTP ${response.status}`);
        error.status = response.status;
        throw error;
    }
    return data;
}

async function createMeasurement(params, codes) {
    const options = { query: { type: params.type } };
    if (params.resolver) options.resolver = params.resolver;

    return globalping("/measurements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            type: "dns",
            target: params.host,
            locations: codes.map(country => ({ country, limit: params.perCountry })),
            measurementOptions: options
        })
    });
}

function probeRowFromResult(item, index) {
    const probe = item.probe || {};
    const result = item.result || {};
    const code = String(probe.country || "").toUpperCase();

    const row = {
        id: `probe-${code}-${index}`,
        source: "probe",
        code,
        name: COUNTRY_NAMES[code] || code || "Unknown",
        city: probe.city || "",
        network: probe.network || (probe.asn ? `AS${probe.asn}` : ""),
        resolver: result.resolver || "",
        time: result.timings && Number.isFinite(result.timings.total) ? Math.round(result.timings.total) : null,
        answers: [],
        status: "pending",
        note: ""
    };

    if (result.status === "in-progress" || !result.status) return row;

    if (result.status !== "finished") {
        row.status = "fail";
        row.note = result.status === "offline" ? "Probe went offline" : "Probe could not run the query";
        return row;
    }

    const rcode = result.statusCodeName || RCODES[result.statusCode] || "";
    row.answers = (result.answers || []).map(answer => makeAnswer(answer.type, answer.ttl, answer.value, current.type));
    row.rcode = rcode;

    if (rcode === "NXDOMAIN") { row.status = "empty"; row.note = "Domain does not exist (NXDOMAIN)"; }
    else if (row.answers.length) { row.status = "ok"; }
    else if (!rcode || rcode === "NOERROR") { row.status = "empty"; row.note = `No ${current.type} record`; }
    else { row.status = "fail"; row.note = `Resolver replied ${rcode}`; }

    return row;
}

function setProbeRows(code, rows) {
    current.rows.set(`probe:${code}`, rows);
}

function markPending(codes, status, note) {
    for (const code of codes) {
        const key = `probe:${code}`;
        const existing = current.rows.get(key) || [];
        if (existing.length && existing.some(row => row.status !== "pending")) continue;
        setProbeRows(code, [{
            id: `probe-${code}-x`, source: "probe", code, name: COUNTRY_NAMES[code] || code,
            city: "", network: "", resolver: "", time: null, answers: [], status, note
        }]);
    }
}

async function pollMeasurement(measurement, myRun, params) {
    const started = Date.now();
    const seen = new Set();

    while (myRun === runId) {
        await sleep(POLL_EVERY_MS);
        if (myRun !== runId) return;

        if (Date.now() - started > PROBE_DEADLINE_MS) {
            markPending(measurement.codes.filter(code => !seen.has(code)), "fail", "No answer in time");
            renderAll();
            return;
        }

        let data;
        try {
            data = await globalping(`/measurements/${encodeURIComponent(measurement.id)}`);
        } catch (error) {
            if (error.status === 429) { await sleep(2500); continue; }
            if (error.status === 404) {
                markPending(measurement.codes.filter(code => !seen.has(code)), "fail", "Result expired");
                renderAll();
                return;
            }
            continue; // temporary network problem: try again until the deadline
        }

        const grouped = new Map();
        (data.results || []).forEach((item, index) => {
            const row = probeRowFromResult(item, index);
            if (!row.code) return;
            if (!grouped.has(row.code)) grouped.set(row.code, []);
            grouped.get(row.code).push(row);
        });

        for (const [code, rows] of grouped) {
            setProbeRows(code, rows);
            if (rows.every(row => row.status !== "pending")) seen.add(code);
        }

        renderAll();

        if (data.status && data.status !== "in-progress") {
            markPending(measurement.codes.filter(code => !grouped.has(code)), "fail", "No probe answered");
            renderAll();
            return;
        }
    }
}

async function runProbes(params, myRun) {
    if (!params.countries.length) return;

    const measurements = [];
    let fatal = null;

    try {
        const created = await createMeasurement(params, params.countries);
        measurements.push({ id: created.id, codes: params.countries });
    } catch (error) {
        if (error.status === 400 || error.status === 422) {
            // Usually "no probe available in one of the countries": try each country on its own.
            const queue = [...params.countries];
            const worker = async () => {
                while (queue.length && myRun === runId) {
                    const code = queue.shift();
                    try {
                        const created = await createMeasurement(params, [code]);
                        measurements.push({ id: created.id, codes: [code] });
                    } catch (inner) {
                        if (inner.status === 429) { fatal = inner; queue.length = 0; }
                        else markPending([code], "fail", "No probe available in this country");
                    }
                }
            };
            await Promise.all([worker(), worker(), worker(), worker()]);
        } else {
            fatal = error;
        }
    }

    if (fatal) {
        const message = fatal.status === 429
            ? "Free test limit reached. Wait a while, or add a free Globalping token under Advanced options."
            : "The country probe service could not be reached.";
        markPending(params.countries, "fail", message);
        current.probeError = message;
        renderAll();
        return;
    }

    await Promise.all(measurements.map(measurement => pollMeasurement(measurement, myRun, params)));
}

/* =========================================================
   SOURCE 2 — PUBLIC DNS-OVER-HTTPS RESOLVERS
   ========================================================= */
async function queryResolver(resolver, params) {
    const row = {
        id: `resolver-${resolver.id}`, source: "resolver", code: "DNS", name: resolver.name, city: "",
        network: resolver.where, resolver: "", time: null, answers: [], status: "pending", note: ""
    };

    const url = `${resolver.url}?name=${encodeURIComponent(params.host)}&type=${encodeURIComponent(params.type)}`;
    let lastError = "Could not be reached";

    for (let attempt = 0; attempt < 2; attempt++) {
        const started = performance.now();
        try {
            const response = await fetchWithTimeout(url, { headers: { Accept: "application/dns-json" }, cache: "no-store" }, 7000);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);

            const data = await response.json();
            row.time = Math.round(performance.now() - started);
            row.answers = (data.Answer || []).map(answer =>
                makeAnswer(DNS_TYPE_NAMES[answer.type] || String(answer.type), answer.TTL, answer.data, params.type));
            const rcode = RCODES[data.Status] || `RCODE ${data.Status}`;
            row.rcode = rcode;

            if (data.Status === 3) { row.status = "empty"; row.note = "Domain does not exist (NXDOMAIN)"; }
            else if (data.Status === 0 && row.answers.length) { row.status = "ok"; }
            else if (data.Status === 0) { row.status = "empty"; row.note = `No ${params.type} record`; }
            else { row.status = "fail"; row.note = `Resolver replied ${rcode}`; }
            return row;
        } catch (error) {
            lastError = error.name === "AbortError" ? "Timed out" : error.message || lastError;
            if (/^HTTP 4/.test(lastError)) break; // a client error will not fix itself
        }
    }

    row.status = "fail";
    row.note = `${lastError} — this resolver did not answer from your browser`;
    return row;
}

async function runResolvers(params, myRun) {
    await Promise.all(RESOLVERS.map(async resolver => {
        const row = await queryResolver(resolver, params);
        if (myRun !== runId) return;
        current.rows.set(`resolver:${resolver.id}`, [row]);
        renderAll();
    }));
}

/* =========================================================
   RUNNING A CHECK
   ========================================================= */
async function runCheck(params) {
    const myRun = ++runId;
    lastParams = params;
    busy = true;
    activeFilter = "all";
    document.querySelectorAll("#filters .filter-btn").forEach(btn => btn.classList.toggle("active", btn.dataset.filter === "all"));

    current = {
        host: params.host,
        type: params.type,
        expected: parseExpected(params.expected, params.type),
        expectedText: params.expected,
        resolverUsed: params.resolver,
        rows: new Map(),
        probeError: "",
        startedAt: new Date()
    };

    // placeholder cards so the page fills in as answers arrive
    markPending(params.countries, "pending", "");
    for (const resolver of RESOLVERS) {
        current.rows.set(`resolver:${resolver.id}`, [{
            id: `resolver-${resolver.id}`, source: "resolver", code: "DNS", name: resolver.name, city: "",
            network: resolver.where, resolver: "", time: null, answers: [], status: "pending", note: ""
        }]);
    }

    checkBtn.disabled = true;
    checkBtnText.textContent = "Checking…";
    $("recheckBtn").disabled = true;
    $("results").classList.remove("hidden");
    renderAll();
    $("results").scrollIntoView({ behavior: "smooth", block: "start" });

    await Promise.allSettled([runProbes(params, myRun), runResolvers(params, myRun)]);

    if (myRun !== runId) return;

    busy = false;
    checkBtn.disabled = false;
    checkBtnText.textContent = "Check propagation";
    $("recheckBtn").disabled = false;
    renderAll();
    refreshLimits();
}

async function refreshLimits() {
    const note = $("limitNote");
    try {
        const data = await globalping("/limits");
        const create = data?.rateLimit?.measurements?.create;
        if (create && Number.isFinite(create.remaining) && Number.isFinite(create.limit)) {
            note.textContent = `FREE COUNTRY TESTS LEFT THIS HOUR: ${create.remaining} OF ${create.limit}`;
            return;
        }
    } catch { /* not important */ }
    note.textContent = "";
}

/* =========================================================
   SHOWING THE RESULTS
   ========================================================= */
const PILL_TEXT = { match: "MATCH", diff: "DIFFERENT", empty: "NO RECORD", fail: "ERROR", pending: "CHECKING…" };

function allRows() {
    const probes = [], resolvers = [];
    for (const [key, rows] of current.rows) (key.startsWith("probe:") ? probes : resolvers).push(...rows);
    probes.sort((a, b) => a.name.localeCompare(b.name) || a.city.localeCompare(b.city));
    return { probes, resolvers };
}

function buildCard(row, kind, context) {
    const card = el("article", `card ${kind}`);

    const head = el("div", "card-head");
    const where = el("div", "where");
    where.appendChild(el("span", "code", row.code));
    const name = el("span", "where-name", row.name);
    if (row.city) name.appendChild(el("span", "where-city", ` · ${row.city}`));
    where.appendChild(name);
    head.appendChild(where);
    head.appendChild(el("span", `pill ${kind}`, PILL_TEXT[kind]));
    card.appendChild(head);

    const meta = [];
    if (row.network) meta.push(row.network);
    if (row.resolver) meta.push(`resolver ${row.resolver}`);
    if (row.time !== null) meta.push(`${row.time} ms`);
    if (meta.length) card.appendChild(el("div", "meta", meta.join(" · ")));

    if (row.answers.length) {
        const list = el("ul", "answers");
        for (const answer of row.answers) {
            const isRequested = answer.type === context.type;
            const item = el("li", isRequested ? "" : "chain");
            const hit = context.expected.length && isRequested &&
                context.expected.some(wanted => matchesExpected(answer.norm, wanted, context.type));
            item.appendChild(el("span", `val${hit ? " hit" : ""}`, isRequested ? answer.value : `${answer.type}  ${answer.value}`));
            if (answer.ttl !== null) item.appendChild(el("span", "ttl", `TTL ${answer.ttl}`));
            list.appendChild(item);
        }
        card.appendChild(list);
    } else if (row.status !== "pending" && row.note) {
        card.appendChild(el("div", "no-answer", row.note));
    }

    return card;
}

function fillGrid(grid, rows, context, emptyText) {
    grid.textContent = "";
    let shown = 0;

    for (const row of rows) {
        const kind = classify(row, context);
        if (activeFilter !== "all" && kind !== activeFilter) continue;
        grid.appendChild(buildCard(row, kind, context));
        shown++;
    }

    if (!shown) grid.appendChild(el("div", "empty-note", emptyText));
}

function renderAll() {
    if (!current) return;

    const { probes, resolvers } = allRows();
    const rows = [...probes, ...resolvers];
    const context = { type: current.type, expected: current.expected, consensus: findConsensus(rows, current.type) };

    // --- counts ---
    const kinds = rows.map(row => classify(row, context));
    const total = rows.length;
    const pending = kinds.filter(kind => kind === "pending").length;
    const responded = kinds.filter(kind => kind === "match" || kind === "diff" || kind === "empty").length;
    const matching = kinds.filter(kind => kind === "match").length;
    const percent = responded ? Math.round((matching / responded) * 100) : 0;

    $("resultTitle").textContent = current.host;
    $("resultSub").textContent =
        `${current.type} RECORD · ${current.startedAt.toLocaleTimeString()}` +
        (current.expected.length ? ` · EXPECTING ${current.expectedText.trim().toUpperCase()}` : "");

    $("statTotal").textContent = String(total);
    $("statResponded").textContent = String(responded);
    $("statMatch").textContent = String(matching);
    $("statMatchLabel").textContent = current.expected.length ? "UPDATED" : "AGREEING";
    $("statPercent").textContent = `${percent}%`;
    $("statBar").style.width = `${percent}%`;

    // --- verdict ---
    const verdict = $("verdict");
    let tone = "busy", title = "", text = "";

    if (busy) {
        title = "Checking…";
        text = `${total - pending} of ${total} locations have answered so far.`;
    } else if (!responded) {
        tone = "bad";
        title = "No location answered";
        text = current.probeError || "None of the locations returned an answer. Check the spelling of the domain, then try again.";
    } else if (current.expected.length) {
        if (matching === responded) {
            tone = "good"; title = "Fully propagated";
            text = `All ${responded} locations that answered return the expected value.`;
        } else if (matching === 0) {
            tone = "bad"; title = "Not propagated yet";
            text = "No location returns the expected value yet. Old answers can stay cached until their TTL runs out.";
        } else {
            tone = "warn"; title = `Propagating — ${matching} of ${responded} updated`;
            text = "Some locations already return the expected value and others still show the old one. Check again in a few minutes.";
        }
    } else {
        const noRecord = kinds.filter(kind => kind === "empty").length;
        const different = kinds.filter(kind => kind === "diff").length;
        if (matching === responded) {
            tone = "good"; title = "Consistent everywhere";
            text = `All ${responded} locations that answered return the same ${current.type} records.`;
        } else if (noRecord && !different) {
            tone = "warn"; title = "Not available everywhere";
            text = "Some locations return no record at all. A new record may still be spreading.";
        } else {
            tone = "warn"; title = "Different answers found";
            text = "Locations return different records. That is normal for CDNs and geo-routing, but during a DNS change it means the update is still spreading. Enter an expected value to check a specific change.";
        }
    }

    verdict.className = `verdict ${tone}`;
    $("verdictTitle").textContent = title;
    $("verdictText").textContent = text;

    // --- cards ---
    $("probeNote").textContent = current.resolverUsed ? `(ASKING ${current.resolverUsed})` : "(EACH ASKS ITS OWN LOCAL RESOLVER)";
    fillGrid($("probeGrid"), probes, context, noCountriesSelected() ? "No countries were selected." : "Nothing to show for this filter.");
    fillGrid($("resolverGrid"), resolvers, context, "Nothing to show for this filter.");
}

function noCountriesSelected() {
    return lastParams && lastParams.countries.length === 0;
}

/* =========================================================
   EXPORT
   ========================================================= */
function exportRows() {
    const { probes, resolvers } = allRows();
    const context = { type: current.type, expected: current.expected, consensus: findConsensus([...probes, ...resolvers], current.type) };

    return [...probes, ...resolvers].map(row => ({
        source: row.source === "probe" ? "country probe" : "public resolver",
        location: row.name,
        country_code: row.source === "probe" ? row.code : "",
        city: row.city,
        network: row.network,
        resolver: row.resolver,
        result: classify(row, context),
        answers: row.answers.map(answer => answer.value),
        ttl: row.answers.map(answer => answer.ttl),
        response_ms: row.time,
        note: row.note
    }));
}

function download(filename, text, type) {
    const blob = new Blob([text], { type });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function exportCSV() {
    if (!current) return;
    const quote = value => `"${String(value ?? "").replace(/"/g, '""')}"`;
    const columns = ["source", "location", "country_code", "city", "network", "resolver", "result", "answers", "ttl", "response_ms", "note"];
    const lines = [columns.join(",")];

    for (const row of exportRows()) {
        lines.push(columns.map(column => {
            const value = row[column];
            return quote(Array.isArray(value) ? value.join(" | ") : value);
        }).join(","));
    }
    download(`dns-propagation-${current.host}-${current.type}.csv`, lines.join("\n"), "text/csv");
}

function exportJSON() {
    if (!current) return;
    download(
        `dns-propagation-${current.host}-${current.type}.json`,
        JSON.stringify({
            domain: current.host,
            record_type: current.type,
            expected: current.expected,
            checked_at: current.startedAt.toISOString(),
            results: exportRows()
        }, null, 2),
        "application/json"
    );
}

/* =========================================================
   START-UP AND EVENTS
   ========================================================= */
function buildForm() {
    RECORD_TYPES.forEach(type => typeSelect.appendChild(new Option(type, type)));

    const saved = (readStorage("dnsprop.countries") || "").split(",").filter(code => COUNTRY_NAMES[code]);
    const initial = new Set(saved.length ? saved : POPULAR);

    COUNTRIES.forEach(([code, name]) => {
        const label = el("label", "country-chip");
        const input = el("input");
        input.type = "checkbox";
        input.value = code;
        input.checked = initial.has(code);
        input.addEventListener("change", updateSelectedCount);
        const face = el("span");
        face.appendChild(el("b", "", code));
        face.appendChild(document.createTextNode(name));
        label.append(input, face);
        countryGrid.appendChild(label);
    });
    updateSelectedCount();

    tokenInput.value = readStorage("dnsprop.token") || "";
    $("year").textContent = new Date().getFullYear();
}

form.addEventListener("submit", event => {
    event.preventDefault();
    if (busy) return;

    let host;
    try { host = parseHost(hostInput.value); }
    catch (error) { showFormError(error.message); hostInput.focus(); return; }

    const countries = selectedCountries();
    const perCountry = Number(perCountrySelect.value) || 1;

    if (countries.length * perCountry > MAX_PROBES) {
        showFormError(`Too many probes selected (${countries.length * perCountry}). The free limit is ${MAX_PROBES} per check — pick fewer countries or 1 probe per country.`);
        return;
    }

    showFormError("");
    hostInput.value = host;
    writeStorage("dnsprop.token", tokenInput.value.trim());

    runCheck({
        host,
        type: typeSelect.value,
        expected: expectedInput.value,
        countries,
        perCountry,
        resolver: resolverSelect.value
    });
});

document.querySelectorAll("[data-select]").forEach(button => {
    button.addEventListener("click", () => {
        const mode = button.dataset.select;
        setCountries(mode === "all" ? COUNTRIES.map(([code]) => code) : mode === "popular" ? POPULAR : []);
    });
});

$("filters").addEventListener("click", event => {
    const button = event.target.closest("[data-filter]");
    if (!button || !current) return;
    activeFilter = button.dataset.filter;
    document.querySelectorAll("#filters .filter-btn").forEach(btn => btn.classList.toggle("active", btn === button));
    renderAll();
});

$("recheckBtn").addEventListener("click", () => { if (lastParams && !busy) runCheck(lastParams); });
$("csvBtn").addEventListener("click", exportCSV);
$("jsonBtn").addEventListener("click", exportJSON);

buildForm();
