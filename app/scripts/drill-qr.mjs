// QR 로 들어오는 휴대폰 화면 깊은 점검 (안드로이드 크롬 기준) — 도커를 켠 뒤: npm run drill:qr
//   큰 화면의 QR 주소(/?room=…)로 들어와서 기다림 · 픽 카드 · 확인 창 · 멈춤 · 결과 · 끝난 방까지, 기기 8종 × 설정 4종으로 모든 상태를 재요.
//   다른 방에 들어가 있던 휴대폰이 새 QR 을 찍었을 때도 봐요. 기기끼리는 서로 상관이 없어서 함께 돌려요.
//   재는 것: 옆으로 넘침 · 화면 끝에 잘린 단추 · 고정된 줄(머리 · 아래 단추)에 가려 끝까지 내려도 안 보이는 것 · 겹친 단추 ·
//            말줄임 없이 잘린 글 · 칸 밖으로 삐져나온 글 · 단추보다 긴 글자 · 한 글자씩 꺾인 글 · 너무 작은 글자 · 작은 누를 곳 ·
//            글자 대비 · 깨진 그림 · 고정된 줄이 화면을 너무 많이 차지함 · 들어오자마자 중요한 글이 가려짐 · 콘솔 오류 · 실패한 요청
//   시험용 방만 만들고 끝나면 지워요. 사진은 ../docs/스크린샷/QR 점검/ (보통 설정 두 기기 + 문제가 처음 나온 화면)
//   ONLY=g360,p412 처럼 기기를 고를 수 있어요. 개발 서버(localhost:8082)에만 쓰세요.
import { chromium, devices } from 'playwright-core'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'

const base = process.env.DRILL_URL || 'http://localhost:8082'
const out = '../docs/스크린샷/QR 점검'
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
const { ADMIN_ID = 'admin', ADMIN_PASSWORD } = process.env
if (!ADMIN_PASSWORD) throw new Error('.env 에 ADMIN_PASSWORD 가 있어야 해요')

const ANDROID = devices['Galaxy S9+'].userAgent.replace(/Chrome\/[\d.]+/, 'Chrome/131.0.0.0')
const dev = (w, h, dpr = 3, extra = {}) => ({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true, userAgent: ANDROID, ...extra })
const DEVICES = {
  g360: ['갤럭시 360×740', dev(360, 740)],
  g360s: ['갤럭시 주소창 펼침 360×640', dev(360, 640)],
  s320: ['작은 폰 320×568', dev(320, 568, 2)],
  fold: ['폴드 바깥 344×882', dev(344, 882)],
  p412: ['픽셀 412×915', dev(412, 915, 2.625)],
  g384: ['갤럭시 노트 384×854', dev(384, 854, 2.8125)],
  land: ['가로 740×360', dev(740, 360)],
  tab: ['안드로이드 태블릿 800×1280', dev(800, 1280, 2)],
}
const ONLY = (process.env.ONLY || '').split(',').filter(Boolean)
const DEVS = Object.entries(DEVICES).filter(([k]) => !ONLY.length || ONLY.includes(k))
// 설정: 밝게 · 어둡게 · 마이픽 글자 아주 크게 · 크롬 글자 확대(설정 → 접근성 → 글자 크기 130%). 쉬운 말은 방 설정으로 따로 봐요
const VARIANTS = [
  ['보통', {}],
  ['어둡게', { theme: 'dark' }],
  ['글자 아주 크게', { text: 'xl' }],
  ['크롬 글자 130%', { zoom: 1.3 }],
]

const H = { 'X-Requested-With': 'mypick', 'Content-Type': 'application/json' }
async function call(cookie, method, path, body) {
  const r = await fetch(base + path, { method, headers: { ...(method === 'GET' ? {} : H), cookie: cookie || '' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const set = r.headers.getSetCookie?.() ?? []
  return { status: r.status, data: await r.json().catch(() => null), cookie: set.length ? set.map((x) => x.split(';')[0]).join('; ') : cookie }
}
const admin = (await call('', 'POST', '/api/admin/login', { id: ADMIN_ID, password: ADMIN_PASSWORD })).cookie
const rooms = []
async function makeRoom(body) {
  const r = await call(admin, 'POST', '/api/admin/rooms', { seconds: 300, grace: 15, closeAll: false, live: false, ...body })
  if (r.status !== 200) throw new Error(`방 만들기 실패: ${JSON.stringify(r.data)}`)
  rooms.push(r.data.id)
  const path = `/api/admin/rooms/${r.data.id}`
  return { id: r.data.id, path, code: (await call(admin, 'GET', path)).data.room.code }
}
const items = async (R) => (await call(admin, 'GET', R.path)).data.items
const addItem = (R, body) => call(admin, 'POST', `${R.path}/items`, body)
const act = (id, what, body) => call(admin, 'POST', `/api/admin/items/${id}/${what}`, body)

// ── 화면 안에서 재는 것 ──
function measure() {
  const W = innerWidth, Hh = innerHeight
  const out = { wide: [], cut: [], cover: [], hide: [], clip: [], bleed: [], btn: [], squeeze: [], tiny: [], small: [], lowc: [], img: [], bars: [], first: [] }
  const seen = (el) => { const d = el.closest('details:not([open])'); if (d && !d.querySelector(':scope > summary')?.contains(el)) return false; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.05 && !el.closest('[aria-hidden="true"], .sr, .sr-only, [hidden]') }
  const name = (el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''}`
  const txt = (el) => ((el.innerText || el.getAttribute('aria-label') || el.value || '').trim().replace(/\s+/g, ' ')).slice(0, 16)
  const fixedish = (el) => { for (let a = el; a && a !== document.body; a = a.parentElement) { const p = getComputedStyle(a).position; if (p === 'fixed' || p === 'sticky') return a } return null }
  if (document.documentElement.scrollWidth > W + 1) out.wide.push(`옆으로 ${document.documentElement.scrollWidth - W}px`)
  // 고정된 줄: 위(머리) · 아래(단추 줄 · 확인 창)가 차지하는 높이
  let topBar = 0, botBar = 0
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el)
    if (!/fixed|sticky/.test(cs.position) || !seen(el) || el.closest('.toasts, .toast, dialog')) continue
    const r = el.getBoundingClientRect()
    if (r.height < 20 || r.width < W * 0.6) continue
    if (r.top <= 1 && r.bottom < Hh * 0.7) topBar = Math.max(topBar, r.bottom)
    if (r.bottom >= Hh - 1 && r.top > Hh * 0.3) botBar = Math.max(botBar, Hh - r.top)
  }
  const free = Hh - topBar - botBar
  if (free < Hh * 0.45) out.bars.push(`고정된 줄이 화면의 ${Math.round(((topBar + botBar) / Hh) * 100)}% (위 ${Math.round(topBar)} · 아래 ${Math.round(botBar)}, 남는 높이 ${Math.round(free)}px)`)
  const inter = [...document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], label.row')].filter(seen)
  // 화면 끝에 잘린 단추 · 링크
  for (const el of inter) { const r = el.getBoundingClientRect(); if (r.right > W + 1 || r.left < -1) out.cut.push(`${name(el)} "${txt(el)}" ${Math.round(r.left)}~${Math.round(r.right)} / 화면 ${W}`) }
  // 작은 누를 곳 (글 사이 링크 · 숨긴 선택 칸은 빼요)
  for (const el of inter) {
    const cs = getComputedStyle(el); const r = el.getBoundingClientRect()
    if (cs.display === 'inline' || (el.tagName === 'INPUT' && /radio|checkbox/.test(el.type) && Number(cs.opacity) < 0.1)) continue
    if (r.width < 40 || r.height < 40) out.small.push(`${name(el)} "${txt(el)}" ${Math.round(r.width)}×${Math.round(r.height)}`)
  }
  // 겹친 단추 (서로 다른 누를 곳이 8px 넘게 겹침)
  const boxes = inter.filter((el) => !(el.tagName === 'INPUT' && Number(getComputedStyle(el).opacity) < 0.1)).map((el) => ({ el, r: el.getBoundingClientRect() }))
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j]
    if (a.el.contains(b.el) || b.el.contains(a.el)) continue
    const ox = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), oy = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top)
    if (ox > 8 && oy > 8 && !fixedish(a.el) === !fixedish(b.el)) out.cover.push(`${name(a.el)} "${txt(a.el)}" ↔ ${name(b.el)} "${txt(b.el)}"`)
  }
  // 글자 검사
  const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const done = new Set()
  for (let n = tw.nextNode(); n; n = tw.nextNode()) {
    const el = n.parentElement
    if (!el || done.has(el) || !n.textContent.trim() || !seen(el) || el.closest('script, style, svg, .toasts')) continue
    done.add(el)
    const cs = getComputedStyle(el)
    const fs = parseFloat(cs.fontSize)
    if (fs < 12 && n.textContent.trim().length > 1) out.tiny.push(`${name(el)} "${n.textContent.trim().slice(0, 14)}" ${fs.toFixed(1)}px`)
    const rg = document.createRange(); rg.selectNodeContents(n)
    const tr = rg.getBoundingClientRect()
    // 말줄임 없이 잘린 글 (자르는 조상 밖으로 나감)
    let clipper = null, ell = false
    for (let a = el; a && a !== document.body; a = a.parentElement) {
      const c = getComputedStyle(a)
      if (c.textOverflow === 'ellipsis' || c.webkitLineClamp !== 'none') { ell = true; break }
      if (c.position === 'fixed') break // 화면에 고정된 줄은 위 상자가 잘라도 밖으로 나와 보여요
      if (/(hidden|clip)/.test(c.overflowX) || /(hidden|clip)/.test(c.overflowY)) { clipper = a; break }
    }
    if (!ell && clipper && tr.width > 2) {
      const cr = clipper.getBoundingClientRect()
      const o = Math.max(tr.right - cr.right, cr.left - tr.left, tr.bottom - cr.bottom - 2)
      if (o > 2) out.clip.push(`${name(el)} "${n.textContent.trim().slice(0, 14)}" ${Math.round(o)}px (자르는 곳 ${name(clipper)})`)
    }
    // 칸 밖으로 삐져나온 글 (자르지 않는 칸)
    if (!clipper && !ell && !/absolute|fixed/.test(cs.position)) {
      let c = el; while (c && /^(inline|contents)$/.test(getComputedStyle(c).display)) c = c.parentElement
      if (c) { const cr = c.getBoundingClientRect(); const o = Math.max(cr.left - tr.left, tr.right - cr.right); if (tr.width > 1 && o > 2) out.bleed.push(`${name(el)} "${n.textContent.trim().slice(0, 14)}" ${Math.round(o)}px`) }
    }
    // 한 글자씩 꺾일 만큼 눌린 글
    const er = el.getBoundingClientRect()
    if (!el.children.length && n.textContent.trim().length >= 6 && er.width < fs * 3.2 && er.height > fs * 4.2) out.squeeze.push(`${name(el)} "${n.textContent.trim().slice(0, 14)}" ${Math.round(er.width)}×${Math.round(er.height)}`)
    // 대비 (배경을 위로 찾아 올라가요)
    const rgb = (s) => (s.match(/[\d.]+/g) || []).map(Number)
    const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
    let bg = null
    for (let a = el; a; a = a.parentElement) { const c = rgb(getComputedStyle(a).backgroundColor); if (c.length >= 3 && (c[3] ?? 1) > 0.9) { bg = c; break } if (getComputedStyle(a).backgroundImage !== 'none' && a !== document.body && a !== document.documentElement) { bg = null; break } }
    const fg = rgb(cs.color)
    if (bg && fg.length >= 3 && (fg[3] ?? 1) > 0.5 && !el.closest('button:disabled, input:disabled, fieldset:disabled, [disabled]')) {
      const [l1, l2] = [lum(fg), lum(bg)].sort((x, y) => y - x)
      const ratio = (l1 + 0.05) / (l2 + 0.05)
      const big = fs >= 24 || (fs >= 18.66 && Number(cs.fontWeight) >= 700)
      if (ratio < (big ? 3 : 4.5)) out.lowc.push(`${name(el)} "${n.textContent.trim().slice(0, 12)}" ${ratio.toFixed(2)}:1`)
    }
  }
  // 단추보다 긴 글자
  for (const b of inter) {
    if (getComputedStyle(b).display === 'inline' || b.querySelector('a, button, img, div, p') || /hidden|clip|auto|scroll/.test(getComputedStyle(b).overflowX)) continue
    const r = b.getBoundingClientRect(); const rg = document.createRange(); rg.selectNodeContents(b); const t = rg.getBoundingClientRect()
    if (t.width > 2 && (t.left < r.left - 1.5 || t.right > r.right + 1.5)) out.btn.push(`${name(b)} "${txt(b)}" 글자 ${Math.round(t.width)} > 단추 ${Math.round(r.width)}`)
  }
  for (const im of document.querySelectorAll('img')) if (seen(im) && im.complete && !im.naturalWidth) out.img.push(im.getAttribute('src')?.slice(0, 40))
  // 들어오자마자(맨 위) 방 이름 · 방 번호 · 지금 할 일 제목이 다른 것에 가려지지 않았는지
  if (scrollY < 2) for (const el of document.querySelectorAll('.m-room strong, .m-room span, .sheet-head h2, .wait h2, .m-join h1, .join-room strong')) {
    if (!seen(el)) continue
    const r = el.getBoundingClientRect(); if (r.bottom > Hh || r.top < 0) continue
    for (const [x, y] of [[r.left + 6, r.top + r.height / 2], [r.left + r.width / 2, r.top + r.height / 2], [r.right - 6, r.top + r.height / 2]]) {
      const hit = document.elementFromPoint(x, y)
      if (hit && !el.contains(hit) && !hit.contains(el)) { out.first.push(`${name(el)} "${txt(el)}" 를 ${name(hit)} "${txt(hit)}" 가 가림`); break }
    }
  }
  return out
}
// 끝까지 내려도 고정된 줄에 가려 못 보는 것: 맨 아래까지 내린 뒤 본문의 마지막 누를 곳 · 글이 아래 단추 줄 위로 올라오는지
async function hidden(p) {
  return p.evaluate(async () => {
    const res = []
    document.documentElement.style.scrollBehavior = 'auto' // 사이트는 부드럽게 스크롤해요: 다 내려간 뒤에 재요
    scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })
    await new Promise((r) => setTimeout(r, 300))
    const Hh = innerHeight
    const bars = [...document.querySelectorAll('body *')].filter((el) => /fixed|sticky/.test(getComputedStyle(el).position) && el.getBoundingClientRect().bottom >= Hh - 1 && el.getBoundingClientRect().top > Hh * 0.3 && el.getBoundingClientRect().width > innerWidth * 0.6)
    const top = Math.min(Hh, ...bars.map((b) => b.getBoundingClientRect().top))
    const main = document.querySelector('main') || document.body
    const all = [...main.querySelectorAll('a[href], button, summary, label.row, p, li, h2, h3, dd')].filter((el) => { const r = el.getBoundingClientRect(); return r.height > 0 && (el.innerText || '').trim() && !el.closest('details:not([open]) > :not(summary)') && getComputedStyle(el).visibility !== 'hidden' && !bars.some((b) => b.contains(el)) && !el.closest('.toasts') })
    for (const el of all) {
      const r = el.getBoundingClientRect()
      if (r.bottom > top + 2 && r.top < Hh) res.push(`${el.tagName.toLowerCase()} "${(el.innerText || '').trim().slice(0, 14)}" 아래 ${Math.round(r.bottom - top)}px 가 고정된 줄에 가림 (끝까지 내려도)`)
    }
    scrollTo({ top: 0, behavior: 'instant' })
    document.documentElement.style.scrollBehavior = ''
    return res.slice(0, 4)
  })
}

const T = { wide: '옆으로 넘침', cut: '화면 끝에 잘린 단추', hide: '끝까지 내려도 고정된 줄에 가림', first: '들어오자마자 중요한 글이 가려짐', cover: '겹친 단추', bars: '고정된 줄이 화면을 너무 많이 차지', clip: '말줄임 없이 잘린 글', bleed: '칸 밖으로 삐져나온 글', btn: '단추보다 긴 글자', squeeze: '한 글자씩 꺾인 글', tiny: '12px 보다 작은 글자', small: '40px 보다 작은 누를 곳', lowc: '글자 대비 부족', img: '깨진 그림', err: '콘솔 오류 · 멈춤', net: '실패한 요청' }
const found = {}
const norm = (x) => x.replace(/"[^"]*"/g, '""').replace(/-?\d+(\.\d+)?(px|%|:1)?/g, '#')
function add(kind, where, list, shotName) {
  for (const x of list) {
    const k = `${kind}|${norm(x)}`
    const e = (found[k] ||= { kind, ex: x, n: 0, at: new Set(), shot: shotName })
    e.n++
    e.at.add(where)
  }
}

const b = await chromium.launch({ channel: 'chrome' })
let screens = 0
async function look(p, label, ctxName, keep) {
  await p.waitForTimeout(350)
  const m = await p.evaluate(measure)
  const where = `${ctxName} · ${label}`
  const fresh = Object.entries(m).some(([k, v]) => v.length && v.some((x) => !found[`${k}|${norm(x)}`]))
  const shot = keep || fresh ? `${label} - ${ctxName}.png`.replace(/[/\\:]/g, '_') : null
  if (shot) await p.screenshot({ path: `${out}/${shot}` })
  for (const [k, v] of Object.entries(m)) add(k, where, v, shot)
  if (/픽 카드|확인 창|고른 뒤|긴 글/.test(label)) {
    const h = await hidden(p)
    const hs = h.length && h.some((x) => !found[`hide|${norm(x)}`]) ? `${label} - ${ctxName} (끝까지 내림).png`.replace(/[/\\:]/g, '_') : null
    if (hs) { await p.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; scrollTo({ top: 1e6, behavior: 'instant' }) }); await p.waitForTimeout(200); await p.screenshot({ path: `${out}/${hs}` }); await p.evaluate(() => { scrollTo({ top: 0, behavior: 'instant' }); document.documentElement.style.scrollBehavior = '' }) }
    add('hide', where, h, hs)
  }
  screens++
}
function watch(p, ctxName, state) {
  p.on('console', (msg) => msg.type() === 'error' && !/Failed to load resource: the server responded with a status of 4(01|03|04|09)/.test(msg.text()) && add('err', `${ctxName} · ${state.at}`, [msg.text().slice(0, 140)]))
  p.on('pageerror', (e) => add('err', `${ctxName} · ${state.at}`, [e.message.slice(0, 140)]))
  p.on('response', (r) => { if (r.status() >= 500) add('net', `${ctxName} · ${state.at}`, [`${r.status()} ${r.url().replace(base, '').split('?')[0]}`]) })
}
async function open(devOpt, v) {
  const ctx = await b.newContext({ ...devOpt, colorScheme: v.theme === 'dark' ? 'dark' : 'light', locale: 'ko-KR' })
  await ctx.addInitScript((v) => {
    try {
      if (v.theme) localStorage.setItem('mypick-theme', v.theme)
      if (v.text) localStorage.setItem('mypick-text', v.text)
    } catch {}
    if (v.zoom) document.addEventListener('DOMContentLoaded', () => (document.documentElement.style.zoom = String(v.zoom)))
  }, v)
  return ctx
}
const pickRow = async (p, label) => p.locator('label.row', { hasText: label }).first().click()
const pickBtn = (p) => p.getByRole('button', { name: /^(픽하기|이걸로 할래요)$/ })
const okBtn = (p) => p.getByRole('button', { name: /^(픽 확정|네, 정했어요)$/ })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

try {
  // ━━ 1. 보통 방: QR 로 들어와 모든 상태 (기기 × 설정 전부) ━━
  const R1 = await makeRoom({ title: '2학년 3반 학급 회의 — 체육대회 · 축제 준비', mode: 'simple' })
  await addItem(R1, { title: '체육대회 반 티셔츠 색을 골라 주세요', note: '가장 많이 받은 색으로 맞춰요.', options: ['하늘색', '연두색', '분홍색', '검은색'] })
  await addItem(R1, { title: '축제 부스로 하고 싶은 것을 세 개까지 골라 주세요', note: '많이 받은 순서로 두 개를 정해요.', maxPick: 3, options: ['먹거리 (떡볶이 · 어묵)', '방탈출 카페', '사진관 · 인생네컷', '보드게임 카페', '귀신의 집', '레트로 오락실', '타로 · 운세', '노래방', '페이스 페인팅', '중고 장터', '퀴즈 대회', '공연 무대', '캘리그라피', '향수 만들기'] })
  await addItem(R1, { title: '우리반단체티셔츠뒷면에넣을문구를띄어쓰기없이아주길게적으면어떻게보이는지확인하는주제제목이에요정말로길어요아직도더길어요', note: 'https://example.com/' + 'a'.repeat(80), options: ['가'.repeat(50), 'W'.repeat(50), '짧음'] })
  const [i1, i2, i3] = (await items(R1)).map((x) => x.id)
  const ctxs = []
  for (const [dk, [dn, dopt]] of DEVS) for (const [vn, v] of VARIANTS) {
    const ctx = await open(dopt, v)
    const p = await ctx.newPage()
    const state = { at: 'QR 입장' }
    const nm = `${dn} · ${vn}`
    watch(p, nm, state)
    ctxs.push({ dk, p, nm, state, keep: vn === '보통' && (dk === 'g360' || dk === 'p412') })
  }
  const each = async (label, fn) => {
    await Promise.all(DEVS.map(async ([dk]) => {
      for (const c of ctxs.filter((c) => c.dk === dk)) {
        c.state.at = label
        try {
          if (fn) await fn(c.p, c)
          await look(c.p, label, c.nm, c.keep)
        } catch (e) {
          add('err', `${c.nm} · ${label}`, [`점검 도구가 이 화면에서 멈춤: ${e.message.split('\n')[0].slice(0, 120)}`])
        }
      }
    }))
    console.log(`  ✓ ${label}`)
  }
  console.log(`■ 보통 방 (QR 로 들어옴) · 휴대폰 ${ctxs.length}대`)
  await each('01 QR 로 들어온 직후', async (p) => { await p.goto(`${base}/?room=${R1.code}`, { waitUntil: 'networkidle' }); await p.waitForTimeout(600) })
  await wait(7500) // 한 손 모드 말풍선이 사라질 때까지
  await each('02 기다림', null)
  await act(i1, 'open')
  await wait(2500)
  await each('03 픽 카드 (선택지 4)', async (p) => p.evaluate(() => scrollTo({ top: 0, behavior: 'instant' })))
  await each('04 고른 뒤', async (p) => pickRow(p, '연두색'))
  await each('05 확인 창', async (p) => pickBtn(p).click())
  await each('06 픽 한 뒤 기다림', async (p) => { await okBtn(p).click(); await p.waitForTimeout(800) })
  await act(i1, 'close')
  await wait(2500)
  await each('07 결과', null)
  await act(i2, 'open')
  await wait(2500)
  await each('08 선택지 많은 픽 카드 (14개 · 세 개까지)', async (p) => p.evaluate(() => scrollTo({ top: 0, behavior: 'instant' })))
  await each('09 선택지 많은 · 세 개 고른 뒤', async (p) => { for (const o of ['방탈출', '보드게임', '노래방']) await pickRow(p, o) })
  await act(i2, 'pause')
  await wait(2000)
  await each('10 잠깐 멈춤', null)
  await act(i2, 'resume')
  await wait(1500)
  await each('11 선택지 많은 · 확인 창', async (p) => { await pickBtn(p).click() })
  await each('12 선택지 많은 · 픽 한 뒤', async (p) => { await okBtn(p).click(); await p.waitForTimeout(800) })
  await act(i2, 'close')
  await wait(2500)
  await each('13 선택지 많은 결과', null)
  await act(i3, 'open')
  await wait(2500)
  await each('14 긴 글 픽 카드', async (p) => p.evaluate(() => scrollTo({ top: 0, behavior: 'instant' })))
  await act(i3, 'close')
  await wait(2500)
  await each('15 긴 글 결과', null)
  await call(admin, 'POST', `${R1.path}/close`)
  await wait(2500)
  await each('16 끝난 방', null)
  for (const c of ctxs) await c.p.context().close()

  // ━━ 2. 다른 들어오기 길 (기기 전부 · 좁은 기기는 설정 전부) ━━
  console.log('■ 다른 들어오기 길')
  const R2 = await makeRoom({ title: '비밀번호 있는 방', mode: 'simple', password: '우리반비번' })
  const R3 = await makeRoom({ title: '입장 코드 방 (엄격)', mode: 'strict' })
  await call(admin, 'POST', `${R3.path}/codes`, { count: 60 })
  const codes = (await call(admin, 'GET', `${R3.path}/codes`)).data.codes.map((c) => c.code)
  const R4 = await makeRoom({ title: '실시간 공개 방', mode: 'simple', live: true })
  await addItem(R4, { title: '점심 메뉴', options: ['김밥', '라면', '돈가스'] })
  await act((await items(R4))[0].id, 'open')
  const R5 = await makeRoom({ title: '쉬운 말 방', mode: 'simple', easy: true })
  await addItem(R5, { title: '소풍 장소를 골라요', options: ['놀이공원', '수목원', '박물관'] })
  await act((await items(R5))[0].id, 'open')
  const R6 = await makeRoom({ title: '입장 마감된 방', mode: 'simple' })
  await call(admin, 'POST', `${R6.path}/lock`, { locked: true })
  const R7 = await makeRoom({ title: '이름을띄어쓰기없이아주길게적은방에들어가있던휴대폰이새로운방의네모난그림을찍었을때어떻게보이는지확인하는방이에요', mode: 'simple' })
  let ci = 1
  // 넷씩 함께: 더 많이 돌리면 1분 안에 틀린 비밀번호가 몰려 한 주소 잠금(50번)에 걸려요
  const jobs = DEVS.flatMap(([dk, [dn, dopt]]) => VARIANTS.slice(0, ['g360', 's320', 'land'].includes(dk) ? 4 : 1).map(([vn, v]) => [dk, dn, dopt, vn, v]))
  const work = async () => { for (let j = jobs.shift(); j; j = jobs.shift()) await visit(...j) }
  const visit = async (dk, dn, dopt, vn, v) => {
    const nm = `${dn} · ${vn}`, keep = vn === '보통' && (dk === 'g360' || dk === 'p412')
    const ctx = await open(dopt, v)
    const state = { at: '' }
    const fresh = () => ctx.clearCookies({ name: 'mp_voter' }) // 방에 들어간 적만 지워요 (기기 표시까지 지우면 틀린 횟수가 한 주소로 모여 잠겨요)
    const go = async (label, url, fn) => {
      const p = await ctx.newPage()
      watch(p, nm, state)
      state.at = label
      try {
        await p.goto(base + url, { waitUntil: 'networkidle' })
        await p.waitForTimeout(900)
        if (fn) await fn(p)
        if (await p.getByText('너무 많이 틀렸어요').count()) throw new Error('잠겨서 이 화면을 보지 못했어요')
        await look(p, label, nm, keep)
      } catch (e) {
        add('err', `${nm} · ${label}`, [`점검 도구가 이 화면에서 멈춤: ${e.message.split('\n')[0].slice(0, 120)}`])
      }
      await p.close()
    }
    await go('20 QR · 비밀번호 묻기', `/?room=${R2.code}`)
    await go('21 QR · 비밀번호 틀림', `/?room=${R2.code}`, async (p) => { await p.getByLabel('방 비밀번호').fill('틀린비번'); await p.getByRole('button', { name: /들어가기/ }).click(); await p.waitForTimeout(700) })
    await go('22 QR · 입장 코드로 바로 들어옴', `/?room=${R3.code}&code=${codes[ci++]}`)
    await fresh()
    await go('23 QR · 이미 쓴 입장 코드', `/?room=${R3.code}&code=${codes[1]}`)
    await fresh()
    await go('24 QR · 실시간 공개 픽 카드', `/?room=${R4.code}`)
    await fresh()
    await go('25 QR · 쉬운 말 픽 카드', `/?room=${R5.code}`)
    await fresh()
    await go('26 QR · 입장 마감된 방', `/?room=${R6.code}`)
    await go('27 QR · 없는 방 번호', `/?room=000000`)
    await go('28 QR · 망가진 주소', `/?room=12ab`)
    await go('29 QR · 다른 방에 들어가 있던 휴대폰', `/?room=${R7.code}`, async (p) => { await p.goto(`${base}/?room=${R2.code}`, { waitUntil: 'networkidle' }); await p.getByText('새로 찍은 방으로 옮길까요').waitFor() })
    await go('30 QR · 새 방으로 옮기다 비밀번호', `/?room=${R2.code}`, async (p) => { await p.getByRole('button', { name: '새 방으로 옮기기' }).click(); await p.getByLabel('방 비밀번호').waitFor(); await p.getByText('방으로 돌아가기').waitFor() })
    await ctx.close()
    console.log(`  ✓ ${nm}`)
  }
  await Promise.all([work(), work(), work(), work()])
} finally {
  await b.close()
  for (const id of rooms) await call(admin, 'DELETE', `/api/admin/rooms/${id}`)
}

// ── 보고 ──
const order = Object.keys(T)
const rows = Object.values(found).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || b.n - a.n)
const lines = [`# QR 입장 휴대폰 점검 (${new Date().toLocaleString('ko-KR')})`, '', `화면 ${screens}개 · 기기 ${DEVS.length}종 · 설정 ${VARIANTS.length}종`, '']
for (const k of order) {
  const rs = rows.filter((r) => r.kind === k)
  if (!rs.length) continue
  lines.push(`## ${T[k]} (${rs.length}가지 · ${rs.reduce((s, r) => s + r.n, 0)}번)`)
  for (const r of rs) lines.push(`- ${r.ex}  — ${r.n}번 · 예: ${[...r.at].slice(0, 3).join(' / ')}${r.at.size > 3 ? ` 외 ${r.at.size - 3}곳` : ''}${r.shot ? ` · 사진: ${r.shot}` : ''}`)
  lines.push('')
}
if (!rows.length) lines.push('✓ 문제를 찾지 못했어요')
writeFileSync(`${out}/점검 결과.md`, lines.join('\n'))
console.log(`\n화면 ${screens}개를 봤어요.`)
for (const k of order) { const rs = rows.filter((r) => r.kind === k); if (rs.length) console.log(`■ ${T[k]} ${rs.length}가지 (${rs.reduce((s, r) => s + r.n, 0)}번)`) }
if (!rows.length) console.log('✓ 문제를 찾지 못했어요')
console.log(`결과: ${out}/점검 결과.md`)
