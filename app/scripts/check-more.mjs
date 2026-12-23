// 검사 (1.1.0 에서 더한 것): 서로 상관없는 묶음 여덟을 따로 띄운 서버에서 동시에 돌려요.
// npm test 가 check.mjs 와 함께 불러요. 이것만 돌리려면: node --disable-warning=ExperimentalWarning scripts/check-more.mjs
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'

const DAY = 86_400_000
const FIRST_PORT = 19_000 + Math.floor(Math.random() * 900)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const day = (t = Date.now()) => new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }) // 한국 날짜 2026-12-22
let n = 0
const ok = (name) => console.log(`  ✓ 더한 것 ${++n}. ${name}`)
export const status = async (call, want, why) => {
  const r = await call
  assert.equal(r.status, want, `${why ?? ''} ${JSON.stringify(r.data)}`)
  return r.data
}

/** 쿠키를 이름마다 들고 다니는 작은 브라우저 */
function browser(base) {
  const jar = {}
  const call = async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(method === 'GET' ? {} : { 'X-Requested-With': 'mypick' }), ...(body ? { 'Content-Type': 'application/json' } : {}), cookie: b.cookie() },
      body: body && JSON.stringify(body),
    })
    const set = res.headers.getSetCookie()
    for (const c of set) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(c)
      if (/Max-Age=0(;|$)/.test(c)) delete jar[name]
      else jar[name] = value
    }
    return { status: res.status, data: await res.json().catch(() => null), set: set[0] ?? null }
  }
  const b = {
    jar,
    cookie: () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '),
    get: (p) => call('GET', p),
    post: (p, x) => call('POST', p, x ?? {}),
    put: (p, x) => call('PUT', p, x),
    del: (p) => call('DELETE', p),
    text: async (p) => Buffer.from(await (await fetch(base + p, { headers: { cookie: b.cookie() } })).arrayBuffer()).toString('utf8'),
  }
  return b
}

/** 임시 폴더에 띄운 서버 하나 (끝나면 끄고 지워요). 화면 시험(e2e-more.mjs)은 env 의 STATIC_DIR 로 빌드한 화면까지 띄워요 */
export async function server(i, env, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'mypick-more-'))
  const port = FIRST_PORT + i
  let child
  const s = {
    base: `http://127.0.0.1:${port}`,
    dir,
    backups: join(dir, 'backups'),
    async start(more = {}) {
      child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.mjs', ...(env.STATIC_DIR ? [] : ['--api-only'])], {
        env: { ...process.env, LISTEN_PORT: port, DATA_DIR: dir, ADMIN_ID: 'boss', ADMIN_PASSWORD: 'correct-horse-1', PUBLIC_ROOMS: '1', PUBLIC_ROOMS_PER_HOUR: '50', ROOM_KEEP_DAYS: '7', BACKUP_KEEP_DAYS: '7', LOGIN_LOCK_AFTER: '3', TRUST_PROXY: '', AUDIT_SECRET: 'check-secret', ...env, ...more },
        stdio: ['ignore', 'ignore', 'inherit'],
      })
      for (let k = 0; k < 80 && !(await fetch(s.base + '/healthz').catch(() => null)); k++) await sleep(100)
    },
    async stop() {
      if (child.exitCode !== null || child.signalCode) return
      child.kill()
      await once(child, 'exit')
    },
    exited: () => once(child, 'exit'),
    db(work) {
      const d = new DatabaseSync(join(dir, 'mypick.db'))
      try {
        return work(d)
      } finally {
        d.close()
      }
    },
    browser: () => browser(s.base),
    async boss() {
      const b = browser(s.base)
      await status(b.post('/api/admin/login', { id: 'boss', password: 'correct-horse-1' }), 200)
      return b
    },
    /** 방을 만들고 { id, code } */
    async room(by, body) {
      const { id } = await status(by.post('/api/admin/rooms', { mode: 'simple', seconds: 0, ...body }), 200)
      return { id, code: (await by.get(`/api/admin/rooms/${id}`)).data.room.code }
    },
    async hostRoom(body) {
      const h = browser(s.base)
      const { id } = await status(h.post('/api/host/create', { mode: 'simple', seconds: 0, hostPassword: 'host-secret', ...body }), 200)
      return { h, id, code: (await h.get(`/api/admin/rooms/${id}`)).data.room.code }
    },
    async item(by, room, body) {
      return (await status(by.post(`/api/admin/rooms/${room.id}/items`, { options: ['가', '나'], seconds: 0, ...body }), 200)).id
    },
    async joined(room, more = {}) {
      const v = browser(s.base)
      await status(v.post('/api/join', { room: room.code, ...more }), 200)
      return v
    },
  }
  try {
    await s.start()
    await fn(s)
  } finally {
    await s.stop()
    rmSync(dir, { recursive: true, force: true })
  }
}

/** 보낼 것을 반만 보내 두고, 그 사이에 다른 일을 한 다음 마저 보내요 */
const slowly = (s, who, method, path, body, meanwhile) =>
  new Promise((done, fail) => {
    const raw = Buffer.from(JSON.stringify(body))
    const req = request(s.base + path, { method, headers: { 'X-Requested-With': 'mypick', 'Content-Type': 'application/json', 'Content-Length': raw.length, cookie: who.cookie() } }, (res) => {
      res.resume()
      res.on('end', () => done(res.statusCode))
    })
    req.on('error', fail)
    req.write(raw.subarray(0, 5))
    setTimeout(() => meanwhile().then(() => req.end(raw.subarray(5)), fail), 200)
  })

/** 사진(로고) 올리기 */
const upload = (s, who, path, fill = 1) =>
  fetch(s.base + path, { method: 'POST', headers: { 'X-Requested-With': 'mypick', cookie: who.cookie() }, body: Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(2000, fill)]) }).then((r) => r.status)
/** 이 방에 들어온 사람들의 표시가 기간이 지난 것처럼 */
const expire = (s, room) => s.db((d) => d.prepare('UPDATE voters SET expires_at=? WHERE room_id=?').run(Date.now() - 1000, room.id))

// ── 1. 백업 · 되돌리기 · 자동 삭제 ────────────────────────
async function backups(s) {
  const names = () => readdirSync(s.backups).sort()
  await s.stop()
  for (let d = 1; d <= 30; d++) writeFileSync(join(s.backups, `mypick-${day(Date.now() - d * DAY)}.db`), '')
  writeFileSync(join(s.backups, `mypick-${day(Date.now() - 9 * DAY)}-101010.db`), '')
  for (const d of [20, 2]) for (const ext of ['.db', '.db-wal']) writeFileSync(join(s.backups, `before-restore-${day(Date.now() - d * DAY)}T01-02-03-004Z${ext}`), '')
  await s.start()
  const week = Array.from({ length: 7 }, (_, d) => `mypick-${day(Date.now() - (6 - d) * DAY)}.db`)
  assert.deepEqual(names().filter((f) => f.startsWith('mypick-')), week)
  assert.deepEqual([...new Set(names().filter((f) => f.startsWith('before-')).map((f) => f.slice(15, 25)))], [day(Date.now() - 2 * DAY)])
  ok('백업은 최근 7일치만: 손으로 뜬 것 · 되돌리기 전 파일도 기간이 지나면 지워요')

  const boss = await s.boss()
  const room = await s.room(boss, { title: '백업 방' })
  const item = await s.item(boss, room, { title: '열어 둔 주제' })
  await status(boss.post(`/api/admin/items/${item}/open`), 200)
  const v = await s.joined(room)
  await s.joined(room) // 아직 픽하지 않은 사람 (모두 픽해서 닫히지 않게)
  const first = (await v.get('/api/me')).data.items[0].options[0].id
  await status(v.post('/api/vote', { item, options: [first] }), 200)
  await s.stop()
  rmSync(join(s.backups, `mypick-${day()}.db`)) // 다음 날 켠 것처럼
  await s.start()
  const count = (d) => ({ ...d.prepare('SELECT (SELECT status FROM items) AS status, (SELECT SUM(votes) FROM options) AS votes, (SELECT COUNT(*) FROM participation) AS did, (SELECT COUNT(*) FROM sessions) AS sessions').get() })
  const copy = new DatabaseSync(join(s.backups, `mypick-${day()}.db`), { readOnly: true })
  assert.deepEqual(count(copy), { status: 'draft', votes: 0, did: 0, sessions: 0 })
  copy.close()
  assert.deepEqual(s.db(count), { status: 'open', votes: 1, did: 1, sessions: 0 })
  ok('픽이 열려 있어도 날마다 백업을 떠요. 그 주제는 ‘열기 전’으로 담겨 마감 전 숫자가 새지 않고, 진짜 저장 파일은 그대로예요')

  assert.match((await status(boss.post('/api/admin/backups'), 409)).error, /‘백업 방’ 방의 ‘열어 둔 주제’/)
  assert.match((await status(boss.post(`/api/admin/backups/mypick-${day()}.db/restore`), 409)).error, /‘백업 방’ 방의 ‘열어 둔 주제’/)
  assert.equal(s.db(count).status, 'open')
  ok('픽이 열려 있으면 백업 만들기도 되돌리기도 막고, 어느 방의 어느 주제 때문인지 알려 줘요')

  await status(boss.post(`/api/admin/items/${item}/close`), 200)
  const snap = (await status(boss.post('/api/admin/backups'), 200)).name
  await s.room(boss, { title: '되돌리기 직전에 만든 방' })
  const gone = s.exited()
  await status(boss.post(`/api/admin/backups/${snap}/restore`), 200)
  await gone
  await s.start()
  const kept = names().filter((f) => f.startsWith(`before-restore-${day()}`))
  assert.equal(kept.length, 1, kept.join())
  const old = new DatabaseSync(join(s.backups, kept[0]), { readOnly: true })
  assert.deepEqual(old.prepare('SELECT title FROM rooms ORDER BY id').all().map((r) => r.title), ['백업 방', '되돌리기 직전에 만든 방'])
  old.close()
  assert.equal(s.db((d) => d.prepare('SELECT COUNT(*) n FROM rooms').get().n), 1)
  ok('되돌리기 직전 상태가 파일 하나에 온전히 남아요')

  const [forgot, dated, booked, stuck, fresh] = await Promise.all(['잊은 방', '마감이 정해진 방', '예약한 방', '예약이 지난 방', '들어온 방'].map((title) => s.hostRoom({ title })))
  const items = await Promise.all([forgot, dated, booked, stuck].map((r) => s.item(r.h, r, { title: '주제', quorum: r === stuck ? 50 : 0 })))
  await status(forgot.h.post(`/api/admin/items/${items[0]}/open`), 200)
  await status(dated.h.post(`/api/admin/items/${items[1]}/schedule`, { closeAt: Date.now() + 2 * DAY }), 200)
  await status(dated.h.post(`/api/admin/items/${items[1]}/open`), 200)
  await status(booked.h.post(`/api/admin/items/${items[2]}/schedule`, { at: Date.now() + 2 * DAY }), 200)
  s.db((d) => {
    d.prepare('UPDATE items SET open_at=? WHERE id=?').run(Date.now() - 8 * DAY, items[3]) // 최소 참여 인원이 안 차서 못 연 예약
    d.prepare('UPDATE rooms SET active_at=?').run(Date.now() - 8 * DAY)
  })
  await s.joined(fresh) // 들어온 것도 ‘쓴 것’
  // 화면에 나오는 ‘지워지는 날’도 같은 셈: 정해 둔 마감 · 여는 때부터 7일
  for (const r of [dated, booked]) assert.equal(Math.floor(((await r.h.get(`/api/admin/rooms/${r.id}`)).data.admin.expiresAt - Date.now()) / DAY), 9)
  await s.stop()
  await s.start()
  assert.deepEqual(s.db((d) => d.prepare("SELECT title FROM rooms WHERE owner='host' ORDER BY title").all().map((r) => r.title)), ['들어온 방', '마감이 정해진 방', '예약한 방'])
  ok('자동 삭제: 끝나는 때 없이 열어 둔 채 잊은 방은 지우고, 마감 · 예약이 남았거나 누가 들어온 방은 두어요')
}

// ── 2. 로그인 · 비밀번호 · 잠금 ───────────────────────────
async function logins(s) {
  const boss = await s.boss()
  const room = await s.room(boss, { title: '빈칸 방', password: 'abcd ' })
  for (const password of ['abcd', 'abcd ', ' abcd']) await s.joined(room, { password })
  const mine = await s.hostRoom({ title: '빈칸 방장', hostPassword: 'host-secret ' })
  for (const hostPassword of ['host-secret', 'host-secret ']) await status(s.browser().post('/api/host/login', { room: mine.code, hostPassword }), 200)
  await status(boss.post('/api/admin/admins', { name: 'helper', password: 'helper-pass-1 ' }), 200)
  const there = s.browser()
  for (const password of ['helper-pass-1', 'helper-pass-1 ']) await status(there.post('/api/admin/login', { id: 'helper', password }), 200)
  ok('비밀번호 끝에 빈칸이 들어가도, 넣든 빼든 들어가져요')

  for (let i = 0; i < 3; i++) await status(there.post('/api/admin/password', { current: 'nope-nope-1', next: 'new-helper-pass' }), 403)
  await status(there.post('/api/admin/password', { current: 'helper-pass-1', next: 'new-helper-pass' }), 429)
  await status(s.browser().post('/api/admin/login', { id: 'helper', password: 'helper-pass-1' }), 200, '여기서 틀려도 로그인은 잠기지 않아요')
  ok('‘내 비밀번호 바꾸기’에서 지금 비밀번호를 여러 번 틀리면 그 자리만 잠겨요')

  await status(boss.post('/api/admin/admins', { name: 'second', password: 'second-pass-1' }), 200)
  const a = s.browser(), b = s.browser()
  for (const x of [a, b]) await status(x.post('/api/admin/login', { id: 'second', password: 'second-pass-1' }), 200)
  await status(a.post('/api/admin/password', { current: 'second-pass-1', next: 'second-pass-2' }), 200)
  assert.deepEqual([(await a.get('/api/admin/rooms')).status, (await b.get('/api/admin/rooms')).status], [200, 401])
  await status(mine.h.post(`/api/admin/rooms/${mine.id}/cohost`, { password: 'co-secret-1' }), 200)
  const co = s.browser()
  await status(co.post('/api/host/login', { room: mine.code, hostPassword: 'co-secret-1' }), 200)
  await status(mine.h.post(`/api/admin/rooms/${mine.id}/cohost`, { password: 'co-secret-2' }), 200)
  assert.deepEqual([(await co.get(`/api/admin/rooms/${mine.id}`)).status, (await mine.h.get(`/api/admin/rooms/${mine.id}`)).status], [401, 200])
  ok('비밀번호를 바꾸면 다른 기기의 예전 로그인 · 예전 공동 진행자는 바로 나가요 (지금 화면은 그대로)')

  await s.stop()
  s.db((d) => d.prepare('SELECT data FROM sessions').all().forEach((r) => JSON.parse(r.data))) // 1.0.5 는 이 표를 모두 JSON 으로 읽어요: 되돌아가도 켜지게
  await s.start()
  assert.deepEqual([(await boss.get('/api/admin/rooms')).status, (await a.get('/api/admin/rooms')).status, (await mine.h.get(`/api/admin/rooms/${mine.id}`)).status], [200, 200, 200])
  await s.stop()
  await s.start({ ADMIN_PASSWORD: 'brand-new-horse-2' })
  assert.deepEqual([(await boss.get('/api/admin/rooms')).status, (await a.get('/api/admin/rooms')).status], [401, 200])
  ok('다시 켜도 로그인이 이어지지만, .env 의 비밀번호를 바꿨으면 최고 관리자의 예전 로그인은 끊겨요')

  // 한꺼번에 찍기: 잠기기 전에 다 찍어 보지 못하게
  const again = s.browser()
  await status(again.post('/api/admin/login', { id: 'boss', password: 'brand-new-horse-2' }), 200)
  const pin = await s.room(again, { title: '찍기', password: '7391' })
  await s.joined(pin, { password: '7391' }) // 한 사람이라도 들어온 방은 견주는 길이 달라요 (맞으면 바로 통과)
  const burst = async (size, right, send) => {
    const rs = await Promise.all(Array.from({ length: size }, (_, i) => send(i === right).then((r) => r.status)))
    return { told: rs.filter((x) => x === 401).length, right: rs[right] }
  }
  const joins = await burst(120, 100, (hit) => s.browser().post('/api/join', { room: pin.code, password: hit ? '7391' : 'nope' }))
  const hosts = await burst(60, 50, (hit) => s.browser().post('/api/host/login', { room: mine.code, hostPassword: hit ? 'host-secret' : 'nope-nope' }))
  const admins = await burst(60, 50, (hit) => s.browser().post('/api/admin/login', { id: 'second', password: hit ? 'second-pass-2' : 'nope-nope' }))
  for (const [name, r, most] of [['방 비밀번호', joins, 20], ['방장', hosts, 12], ['관리자', admins, 12]]) {
    assert.equal(r.right, 429, `${name}: 잠긴 뒤에는 맞아도 알려 주지 않아요`)
    assert.ok(r.told <= most, `${name}: 답을 ${r.told}번이나 받았어요`)
  }
  await s.stop()
  await s.start({ ADMIN_PASSWORD: 'brand-new-horse-2' })
  const top = await burst(60, 50, (hit) => s.browser().post('/api/admin/login', { id: 'boss', password: hit ? 'brand-new-horse-2' : 'nope-nope' }))
  assert.deepEqual(top, { told: 3, right: 429 }, '최고 관리자')
  ok('비밀번호를 한꺼번에 수백 개 보내도 잠금이 걸려요 (누가 들어온 방 · 최고 관리자도)')

  // 계산하는 사이에 빠진 관리자 · 바뀐 비밀번호
  await s.stop()
  await s.start({ ADMIN_PASSWORD: 'brand-new-horse-2' })
  const chief = s.browser()
  await status(chief.post('/api/admin/login', { id: 'boss', password: 'brand-new-horse-2' }), 200)
  const late = s.browser()
  const { id: second } = (await chief.get('/api/admin/admins')).data.admins.find((x) => x.name === 'second')
  await Promise.all([late.post('/api/admin/login', { id: 'second', password: 'second-pass-2' }), sleep(8).then(() => status(chief.del(`/api/admin/admins/${second}`), 200))])
  await status(late.get('/api/admin/rooms'), 401, '빠진 관리자')
  const lateCo = s.browser()
  await Promise.all([lateCo.post('/api/host/login', { room: mine.code, hostPassword: 'co-secret-2' }), sleep(8).then(() => status(chief.post(`/api/admin/rooms/${mine.id}/cohost`, { password: null }), 200))])
  await status(lateCo.get(`/api/admin/rooms/${mine.id}`), 401, '없앤 공동 진행자')
  ok('로그인하는 바로 그 순간에 관리자 · 공동 진행자를 빼도 들어오지 못해요')

  const change = (password) => mine.h.put(`/api/admin/rooms/${mine.id}`, { title: '빈칸 방장', seconds: 0, ...(password ? { password } : {}) })
  for (let i = 0; i < 28; i++) await status(change(`pass-${i}`), 200) // 앞에서 공동 진행자 비밀번호를 두 번 정했어요
  await status(change('pass-x'), 200)
  await status(change('pass-y'), 200)
  await status(change('pass-z'), 429)
  await status(change(), 200, '비밀번호가 아닌 설정은 그대로 바꿔요')
  ok('비밀번호를 끝없이 바꿔서 서버를 붙잡아 두지 못해요 (방마다 한 시간에 30번)')
}

// ── 3. 방 · 주제 ──────────────────────────────────────────
async function rooms(s) {
  const boss = await s.boss()
  const room = await s.room(boss, { title: '천천히 방' })
  const view = async () => (await boss.get(`/api/admin/rooms/${room.id}`)).data
  const open = (id) => () => status(boss.post(`/api/admin/items/${id}/open`), 200)
  const close = (id) => status(boss.post(`/api/admin/items/${id}/close`), 200)
  const one = await s.item(boss, room, { title: '처음 주제' })
  assert.equal(await slowly(s, boss, 'PUT', `/api/admin/items/${one}`, { title: '바꿔치기', options: ['다', '라'], seconds: 0 }, open(one)), 409)
  let seen = (await view()).items[0]
  assert.deepEqual([seen.title, seen.status, seen.options.map((o) => o.label)], ['처음 주제', 'open', ['가', '나']])
  await close(one)
  const two = await s.item(boss, room, { title: '둘째 주제' })
  assert.equal(await slowly(s, boss, 'PUT', `/api/admin/rooms/${room.id}`, { title: '천천히 방', live: true, seconds: 0 }, open(two)), 409)
  assert.equal((await view()).room.live, false)
  await close(two)
  const three = await s.item(boss, room, { title: '셋째 주제' })
  assert.equal(await slowly(s, boss, 'POST', `/api/admin/items/${three}/schedule`, { at: Date.now() + DAY }, open(three)), 409)
  await close(three)
  ok('일부러 천천히 보내도, 그 사이에 연 주제의 선택지 · 결과 공개 방식 · 예약은 바뀌지 않아요')

  // 자동 삭제를 미루는 일들
  const mine = await s.hostRoom({ title: '쓰는 방' })
  const back = () => s.db((d) => d.prepare('UPDATE rooms SET active_at=? WHERE id=?').run(Date.now() - 5 * DAY, mine.id))
  const left = async () => Math.floor(((await mine.h.get(`/api/admin/rooms/${mine.id}`)).data.admin.expiresAt - Date.now()) / DAY)
  back()
  assert.equal(await left(), 2)
  const hi = await s.item(mine.h, mine, { title: '방장이 더한 주제' })
  assert.equal(await left(), 7)
  back()
  const guest = await s.joined(mine)
  await s.joined(mine)
  assert.equal(await left(), 7)
  await status(mine.h.post(`/api/admin/items/${hi}/open`), 200)
  back()
  await status(guest.post('/api/vote', { item: hi, options: [] }), 200)
  assert.equal(await left(), 7)
  back()
  await status(guest.post('/api/join', { room: mine.code }), 200)
  assert.equal(await left(), 7)
  await status(mine.h.post(`/api/admin/items/${hi}/close`), 200)
  ok('주제를 더하거나 · 누가 들어오거나(다시 들어온 것도) · 픽하면 자동 삭제가 그날부터 다시 세져요')

  await status(boss.put('/api/admin/banned', { words: '시발\n바보' }), 200)
  await s.item(mine.h, mine, { title: '언제 볼까', options: ['오후 3시', '발표 순서'] })
  const set = (title, more = {}) => mine.h.put(`/api/admin/rooms/${mine.id}`, { title, seconds: 0, ...more })
  await status(set('바보 방'), 400)
  await status(mine.h.post(`/api/admin/rooms/${mine.id}/items`, { title: '바\u3164보', options: ['가', '나'], seconds: 0 }), 400, '안 보이는 글자를 끼워도 걸러요')
  s.db((d) => d.prepare("UPDATE rooms SET title='바보 방', screen_notice='바보' WHERE id=?").run(mine.id)) // 낱말을 막기 전에 지은 이름 · 공지
  await status(set('바보 방', { capacity: 30 }), 200, '이름을 그대로 두고 다른 설정만 바꾸는 것은 돼요')
  await status(mine.h.post(`/api/admin/rooms/${mine.id}/screen`, { mode: 'auto' }), 200)
  await status(mine.h.post(`/api/admin/rooms/${mine.id}/screen`, { mode: 'notice', notice: '바보' }), 400)
  ok('막을 낱말: 선택지 둘이 이어져 생긴 말은 두고, 방 이름을 고칠 때도 걸러요')

  const now = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' })
  const csv = await boss.text(`/api/admin/rooms/${room.id}/results.csv`)
  const log = await boss.text('/api/admin/audit.csv')
  assert.equal(/"내려받은 때","([^"]+)"/.exec(csv)[1].slice(0, 15), now.slice(0, 15))
  assert.match(log, new RegExp(`"\\d+","${day()} \\d{2}:\\d{2}:\\d{2}","`))
  assert.equal((await boss.get('/api/admin/stats')).data.days.at(-1).day, day())
  ok('통계 날짜 · 내려받은 파일의 시각은 한국 시각이에요')

  const wait = await s.room(boss, { title: '예약 방' })
  const v = await s.joined(wait)
  const late = await s.item(boss, wait, { title: '늦은 주제', quorum: 50 })
  s.db((d) => d.prepare('UPDATE items SET open_at=?, close_at=? WHERE id=?').run(Date.now() - 3_600_000, Date.now() - 60_000, late))
  assert.equal((await v.get('/api/me')).data.nextOpenAt, null)
  await status(boss.put(`/api/admin/items/${late}`, { title: '늦은 주제', options: ['가', '나'], seconds: 0, quorum: 0 }), 200)
  for (let i = 0; i < 30 && (await v.get('/api/me')).data.items[0]?.status !== 'open'; i++) await sleep(100)
  seen = (await v.get('/api/me')).data.items[0]
  assert.deepEqual([seen.status, seen.closeAt, seen.closesAt], ['open', null, null])
  await status(v.post('/api/vote', { item: late, options: [seen.options[0].id] }), 200)
  for (let i = 0; i < 40 && (await v.get('/api/me')).data.items[0].status !== 'closed'; i++) await sleep(100)
  assert.equal((await v.get('/api/me')).data.items[0].reason, '모두 픽함')
  ok('지난 예약 시각은 참여자에게 보이지 않고, 지난 마감 예약이 있던 주제도 모두 픽하면 닫혀요')

  const queued = await s.item(boss, wait, { title: '앞 주제를 기다리는 예약', quorum: 50 })
  const past = Date.now() - 60_000
  s.db((d) => d.prepare('UPDATE items SET open_at=? WHERE id=?').run(past, queued))
  await status(boss.post(`/api/admin/items/${queued}/schedule`, { closeAt: Date.now() + DAY }), 200)
  assert.equal((await boss.get(`/api/admin/rooms/${wait.id}`)).data.items.at(-1).openAt, past)
  await status(boss.post(`/api/admin/items/${queued}/schedule`, { at: past }), 400, '새로 보낸 때는 지났으면 안 돼요')
  ok('여는 때가 지나 기다리는 주제에도 마감 때를 정할 수 있어요')

  const feed = new AbortController()
  let heard = ''
  const events = await fetch(`${s.base}/api/events?room=${wait.code}`, { headers: { cookie: v.cookie() }, signal: feed.signal })
  ;(async () => {
    for await (const c of events.body) heard += Buffer.from(c)
  })().catch(() => {})
  for (const [what, work] of [
    ['고치기', () => boss.put(`/api/admin/items/${queued}`, { title: '새 제목', options: ['가', '나'], seconds: 0, quorum: 50 })],
    ['지우기', () => boss.del(`/api/admin/items/${queued}`)],
  ]) {
    await sleep(700) // 앞의 알림이 다 나간 뒤에
    heard = ''
    await status(work(), 200)
    await sleep(700)
    assert.match(heard, /data: 1\n/, what)
  }
  feed.abort()
  ok('준비 중인 주제를 고치거나 지우면 다른 화면에도 바로 알려요')

  const timed = await s.item(boss, room, { title: '늘린 주제', seconds: 3500 })
  await open(timed)()
  await status(boss.post(`/api/admin/items/${timed}/extend`, { seconds: 300 }), 200)
  await close(timed)
  await status(boss.post(`/api/admin/items/${timed}/copy`), 200)
  assert.deepEqual((await view()).items.slice(-2).map((x) => [x.seconds, x.extra]), [[3500, 300], [3500, 0]])
  s.db((d) => d.prepare('UPDATE items SET seconds=3900 WHERE id=?').run(timed)) // 1.1.0 전에 늘린 주제
  await status(boss.post(`/api/admin/items/${timed}/copy`), 200)
  const last = (await view()).items.at(-1)
  assert.equal(last.seconds, 3600)
  await status(boss.put(`/api/admin/items/${last.id}`, { title: '제목만', options: ['가', '나'], seconds: 3900 }), 200)
  assert.deepEqual([(await view()).items.at(-1).title, (await view()).items.at(-1).seconds], ['제목만', 3600])
  ok('늘린 시간은 복사할 때 따라가지 않고, 예전에 한 시간을 넘긴 주제도 고칠 수 있어요')

  const make = (title, options = ['가', '나']) => boss.post(`/api/admin/rooms/${room.id}/items`, { title, options, seconds: 0 })
  for (const blank of ['\u3164', '\u200b\u200b', '\u2800', ' \u115f ']) await status(make(blank), 400, `안 보이는 제목 ${JSON.stringify(blank)}`)
  for (const twin of ['산\u200b', '산\ufeff', '산'.normalize('NFD'), ' 산']) await status(make('같아 보이는 선택지', ['산', twin]), 400, JSON.stringify(twin))
  await status(make('그림 글자', ['👨‍👩‍👧', '❤️']), 200)
  ok('안 보이는 글자만으로 된 이름, 똑같아 보이는 선택지는 받지 않아요')

  // 끝낸 방 다시 열기
  const act = (by, what, body) => by.post(`/api/admin/rooms/${mine.id}/${what}`, body)
  await status(act(mine.h, 'reopen'), 409, '끝나지 않은 방')
  await status(act(mine.h, 'close'), 200)
  await status(s.browser().post('/api/join', { room: mine.code }), 403)
  await status(act(mine.h, 'cohost', { password: 'co-secret-1' }), 200)
  const co = s.browser()
  await status(co.post('/api/host/login', { room: mine.code, hostPassword: 'co-secret-1' }), 200)
  await status(act(co, 'reopen'), 403, '공동 진행자')
  assert.equal((await status(act(mine.h, 'reopen'), 200)).locked, false)
  const after = (await mine.h.get(`/api/admin/rooms/${mine.id}`)).data
  assert.deepEqual([after.room.closed, after.room.locked, after.items[0].status, after.items[0].voted], [false, false, 'closed', 1])
  await s.joined(mine)
  await status(act(mine.h, 'lock', { locked: true }), 200)
  await status(act(mine.h, 'close'), 200)
  assert.equal((await status(act(mine.h, 'reopen'), 200)).locked, true, '진행자가 닫아 둔 입장은 닫힌 채로')
  await status(act(mine.h, 'close'), 200)
  await status(act(boss, 'archive', { archived: true }), 200)
  await status(act(boss, 'reopen'), 409, '보관한 방')
  ok('끝낸 방 다시 열기: 결과는 그대로, 입장은 끝내기 전 그대로. 공동 진행자는 못 하고 보관한 방은 먼저 꺼내요')
}

// ── 4. 입장 표시 (방을 오가도 한 사람) ─────────────────────
async function tickets(s) {
  const boss = await s.boss()
  const [a, b] = [await s.room(boss, { title: '가 방' }), await s.room(boss, { title: '나 방' })]
  const joined = async (r) => (await boss.get(`/api/admin/rooms/${r.id}`)).data.joined
  const v = await s.joined(a)
  await s.joined(a) // 한 사람 더 (혼자 픽해서 바로 닫히지 않게)
  const item = await s.item(boss, a, { title: '주제' })
  await status(boss.post(`/api/admin/items/${item}/open`), 200)
  const options = [(await v.get('/api/me')).data.items[0].options[0].id]
  await status(v.post('/api/vote', { item, options }), 200)
  await status(v.post('/api/join', { room: b.code }), 200)
  assert.equal((await v.get('/api/me')).data.room.code, b.code)
  await status(v.post('/api/vote', { item, options }), 404, '지금 방의 주제가 아니에요')
  await status(v.post('/api/join', { room: a.code }), 200)
  const me = (await v.get('/api/me')).data
  assert.deepEqual([me.room.code, me.items[0].mine, await joined(a), await joined(b)], [a.code, true, 2, 1])
  await status(v.post('/api/vote', { item, options }), 409, '이미 픽했어요')
  ok('다른 방에 갔다 와도 같은 사람이에요 (두 번 픽하지 못하고, 들어온 사람 수도 그대로)')

  const strict = await s.room(boss, { title: '엄격 방', mode: 'strict' })
  await status(boss.post(`/api/admin/rooms/${strict.id}/codes`, { count: 1 }), 200)
  const code = (await boss.get(`/api/admin/rooms/${strict.id}/codes`)).data.codes[0].code
  await status(v.post('/api/join', { room: strict.code, entryCode: code }), 200)
  await status(v.post('/api/join', { room: b.code }), 200)
  await status(v.post('/api/join', { room: strict.code, entryCode: code }), 200, '쓴 코드라도 그 코드로 들어왔던 기기는 이어 가요')
  await status(s.browser().post('/api/join', { room: strict.code, entryCode: code }), 409)
  assert.equal(await joined(strict), 1)
  await status(boss.put(`/api/admin/rooms/${strict.id}/codes`, { code }), 200)
  await status(v.post('/api/join', { room: strict.code, entryCode: code }), 200)
  await status(s.browser().post('/api/join', { room: strict.code, entryCode: code }), 409, '원래 휴대폰이 들어왔으면 다시 닫혀요')
  ok('엄격 방: 다른 방에 다녀온 같은 휴대폰은 쓴 코드로 다시 들어와요 (다른 기기는 여전히 막히고, 다시 열어 준 코드도 한 번이면 닫혀요)')

  await status(v.post('/api/join', { room: b.code }), 200)
  await status(v.post('/api/leave'), 409, '진행 중인 방')
  await status(boss.post(`/api/admin/rooms/${b.id}/close`), 200)
  await status(v.post('/api/leave'), 200)
  await status(v.get('/api/me'), 401)
  assert.match(v.jar.mp_voter, /^\.[a-f0-9]{64}/)
  await status(boss.post(`/api/admin/rooms/${b.id}/reopen`), 200)
  await status(v.post('/api/join', { room: b.code }), 200)
  assert.equal(await joined(b), 1)
  ok('끝난 방에서 나간 뒤 그 방을 다시 열어도 같은 사람으로 들어와요')

  const single = s.browser()
  single.jar.mp_voter = v.jar.mp_voter.split('.')[0]
  assert.equal((await single.get('/api/me')).data.room.code, b.code)
  for (let i = 0; i < 12; i++) await status(v.post('/api/join', { room: (await s.room(boss, { title: `방 ${i}` })).code }), 200)
  assert.equal(v.jar.mp_voter.split('.').length, 10)
  ok('1.0.5 까지의 표시도 그대로 통하고, 표시는 10개까지만 들고 있어요')

  const life = (set) => Number(/Max-Age=(\d+)/.exec(set)[1]) / 86_400
  const g = await s.joined(a)
  assert.equal((await g.get('/api/me')).set, null)
  const { until } = s.db((d) => d.prepare('SELECT expires_at AS until FROM voters WHERE room_id=? ORDER BY id DESC').get(a.id))
  assert.ok(until - Date.now() > 7 * DAY, '다음 주 같은 요일에는 지난주보다 늦게 열어도 이어져요')
  assert.equal((until + 9 * 3_600_000) % DAY, 0, '한국 날짜로 그날 밤까지')
  const age = (ms) => s.db((d) => d.prepare('UPDATE voters SET expires_at=? WHERE room_id=?').run(Date.now() + ms, a.id))
  age(3 * DAY)
  assert.ok(life((await g.get('/api/me')).set) > 6.9)
  assert.equal((await g.get('/api/me')).set, null, '하루에 한 번만')
  await status(boss.post(`/api/admin/items/${item}/close`), 200)
  const long = await s.item(boss, a, { title: '20일 동안 여는 주제' })
  await status(boss.post(`/api/admin/items/${long}/schedule`, { closeAt: Date.now() + 20 * DAY }), 200)
  await status(boss.post(`/api/admin/items/${long}/open`), 200)
  assert.ok(life((await g.get('/api/me')).set) > 20.9)
  age(-1000)
  await status(g.get('/api/me'), 401)
  const plan = await s.room(boss, { title: '열흘 뒤 방' })
  await status(boss.post(`/api/admin/items/${await s.item(boss, plan, { title: '열흘 뒤에 여는 주제' })}/schedule`, { at: Date.now() + 10 * DAY }), 200)
  assert.ok(life((await (await s.joined(plan)).get('/api/me')).set) > 10.9)
  ok('방을 쓰는 동안 입장 표시가 늘어나고, 오래 열어 두거나 나중에 열기로 한 주제가 있으면 그다음 날까지 이어져요')

  // 기간이 지난 표시는 ‘들어온 사람’에서 빼기
  const monthly = await s.room(boss, { title: '달마다 모이는 방', capacity: 3, closeAll: false })
  const people = [await s.joined(monthly), await s.joined(monthly), await s.joined(monthly)]
  expire(s, monthly) // 지난달에 들어온 표시
  for (const p of people) await status(p.post('/api/join', { room: monthly.code }), 200, '정원 3명')
  const now = async () => (await boss.get(`/api/admin/rooms/${monthly.id}`)).data
  const poll = await s.item(boss, monthly, { title: '찬반', options: ['찬성', '반대'], rule: 'majority', basis: 'joined' })
  await status(boss.post(`/api/admin/items/${poll}/open`), 200)
  const yes = (await people[0].get('/api/me')).data.items[0].options[0].id
  for (const p of people) await status(p.post('/api/vote', { item: poll, options: [yes] }), 200)
  expire(s, monthly) // 픽하고 나서 기간이 지나도 이 주제에서는 그대로 세요
  assert.equal((await now()).joined, 3)
  await status(boss.post(`/api/admin/items/${poll}/close`), 200)
  const end = await now()
  assert.deepEqual([end.items[0].voted, end.items[0].eligible, end.items[0].outcome, end.joined], [3, 3, 'pass', 0])
  await status(boss.post(`/api/admin/rooms/${plan.id}/close`), 200)
  expire(s, plan)
  assert.equal(await joined(plan), 1, '끝난 방은 들어왔던 사람 그대로')
  ok('기간이 지난 입장 표시는 들어온 사람 · 정원 · 통과 기준에서 빼요 (같은 사람을 두 번 세지 않게)')
}

// ── 5. 몰려오거나 막힌 요청 ───────────────────────────────
async function strain(s) {
  const boss = await s.boss()
  const { h, id, code } = await s.hostRoom({ title: '막힌 휴대폰이 있는 방' })
  for (let i = 0; i < 25; i++) await s.item(h, { id }, { title: '가'.repeat(100), options: Array.from({ length: 30 }, (_, k) => k + '나'.repeat(70)) })
  // 큰 답을 여러 번 청하고 읽지 않는 연결 (신호가 끊긴 휴대폰): 끝내라고 해도 바로 끊기지 않아요
  const ask = (path) => `GET ${path} HTTP/1.1\r\nHost: x\r\nCookie: ${h.cookie()}\r\n\r\n`
  const stuck = connect(Number(new URL(s.base).port), '127.0.0.1')
  stuck.on('error', () => {})
  stuck.pause()
  stuck.write(ask(`/api/admin/rooms/${id}`).repeat(40) + ask(`/api/events?room=${code}`))
  for (let k = 0; k < 50 && !(await boss.get('/api/admin/overview')).data.server.connections; k++) await sleep(100)
  await s.item(h, { id }, { title: '지우기 바로 앞' }) // 이 방에 알림이 나갈 차례
  await status(h.del(`/api/admin/rooms/${id}`), 200)
  await sleep(1200)
  await status(boss.get('/api/admin/rooms'), 200)
  stuck.destroy()
  ok('막힌 휴대폰이 붙어 있는 방을 지워도 서버가 꺼지지 않아요')

  const photo = await s.hostRoom({ title: '로고 방' })
  const photos = () => readdirSync(join(s.dir, 'uploads')).length
  const path = `/api/admin/rooms/${photo.id}/logo`
  assert.deepEqual(new Set(await Promise.all(Array.from({ length: 12 }, (_, k) => upload(s, photo.h, path, k)))), new Set([200]))
  assert.equal(photos(), 1)
  await Promise.all([upload(s, photo.h, path), upload(s, photo.h, path), photo.h.del(`/api/admin/rooms/${photo.id}`)])
  assert.equal(photos(), 0)
  ok('로고를 한꺼번에 올리거나 올리는 사이에 방을 지워도, 안 쓰는 사진이 남지 않아요')

  const many = await s.hostRoom({ title: '주제가 많은 방' })
  s.db((d) => {
    const add = d.prepare('INSERT INTO items(room_id, pos, title, seconds) VALUES(?,?,?,0)')
    d.exec('BEGIN')
    for (let i = 1; i < 500; i++) add.run(many.id, i, `주제 ${i}`)
    d.exec('COMMIT')
  })
  await s.item(many.h, many, { title: '500번째' })
  await status(many.h.post(`/api/admin/rooms/${many.id}/items`, { title: '501번째', options: ['가', '나'], seconds: 0 }), 409)
  const plans = s.db((d) => ['SELECT * FROM items WHERE room_id=1', 'SELECT * FROM options WHERE item_id=1', 'SELECT * FROM voters WHERE room_id=1', 'SELECT * FROM codes WHERE voter_id=1', 'SELECT * FROM participation WHERE voter_id=1'].flatMap((q) => d.prepare(`EXPLAIN QUERY PLAN ${q}`).all().map((x) => x.detail)))
  for (const detail of plans) assert.match(detail, /^SEARCH/, detail)
  ok('한 방의 주제는 500개까지, 방 하나를 읽고 지울 때 다른 방의 것을 훑지 않아요')
}

// ── 6. 올린 뒤 · 되돌린 뒤 첫 켜기 ────────────────────────
async function firstBoot(s) {
  const long = Date.now() - 8 * DAY
  const [used, booked, idle] = await Promise.all(['쓰는 방', '예약한 방', '안 쓰는 방'].map((title) => s.hostRoom({ title })))
  const [open, wait] = await Promise.all([used, booked, idle].map((r) => s.item(r.h, r, { title: '주제', quorum: r === booked ? 50 : 0 })))
  await status(used.h.post(`/api/admin/items/${open}/open`), 200)
  await s.stop()
  s.db((d) => {
    d.exec('ALTER TABLE items DROP COLUMN extra') // 1.0.5 의 저장 파일
    d.prepare('UPDATE rooms SET active_at=?').run(long)
    d.prepare('UPDATE items SET open_at=? WHERE id=?').run(long, wait)
  })
  const titles = () => s.db((d) => d.prepare('SELECT title FROM rooms ORDER BY title').all().map((r) => r.title))
  await s.start()
  assert.deepEqual(titles(), ['쓰는 방', '예약한 방'])
  ok('1.0.5 에서 올린 첫 켜기에 열어 두거나 예약해 둔 방장 방이 지워지지 않아요')

  let boss = await s.boss()
  const logo = `/api/admin/rooms/${used.id}/logo`
  await status(used.h.post(`/api/admin/items/${open}/close`), 200)
  assert.deepEqual([await upload(s, boss, '/api/admin/logo'), await upload(s, used.h, logo)], [200, 200])
  const snap = (await status(boss.post('/api/admin/backups'), 200)).name
  const copy = new DatabaseSync(join(s.backups, snap)) // 8일 전에 마지막으로 쓴 방 · 이미 지나간 예약이 든 백업
  copy.prepare('UPDATE rooms SET active_at=?').run(long)
  copy.prepare('UPDATE items SET open_at=?, quorum=0 WHERE id=?').run(long, wait)
  copy.close()
  assert.deepEqual([await upload(s, boss, '/api/admin/logo', 2), await upload(s, used.h, logo, 2)], [200, 200]) // 백업 뒤에 바뀐 로고
  const off = s.exited()
  await status(boss.post(`/api/admin/backups/${snap}/restore`), 200)
  await off
  await s.start()
  await sleep(1500) // 예약을 여는 일은 1초마다
  boss = await s.boss() // 되돌리면 모두 다시 로그인해요
  assert.deepEqual(titles(), ['쓰는 방', '예약한 방'])
  const view = (await boss.get(`/api/admin/rooms/${booked.id}`)).data
  assert.deepEqual([view.items[0].status, view.items[0].openAt], ['draft', null])
  assert.deepEqual([(await boss.get('/api/org')).data.logo, (await boss.get(`/api/admin/rooms/${used.id}`)).data.org.logo], [null, null])
  ok('백업으로 되돌린 뒤: 방장 방이 바로 지워지지 않고, 지나간 예약이 저절로 열리지 않고, 없는 로고는 비워요')

  const half = readFileSync(join(s.backups, snap)).subarray(0, 40_000) // 뜨다가 끊긴 백업
  writeFileSync(join(s.backups, `mypick-${day()}-000001.db`), half)
  await status(boss.post(`/api/admin/backups/mypick-${day()}-000001.db/restore`), 409)
  await s.stop()
  writeFileSync(join(s.dir, 'restore-pending.db'), half) // 옮기다 끊긴 채 꺼진 서버
  await s.start()
  await status(boss.get('/api/admin/rooms'), 200)
  assert.deepEqual([titles(), existsSync(join(s.dir, 'restore-pending.db'))], [['쓰는 방', '예약한 방'], false])
  ok('온전하지 않은 백업으로는 되돌리지 않고, 되돌리다 끊겼으면 지금 파일 그대로 켜져요')

  await s.stop()
  const old = day(Date.now() - 8 * DAY)
  for (const f of [`mypick-${old}-101010.db`, `before-restore-${old}T01-02-03.db`]) writeFileSync(join(s.backups, f), '')
  await s.start({ BACKUP_KEEP_DAYS: '0' })
  assert.deepEqual(readdirSync(s.backups).filter((f) => f.includes(old)), [])
  ok('자동 백업을 꺼 두어도, 손으로 뜬 것과 되돌리기 전 파일은 7일 뒤에 지워요')
}

// ── 7. 기록을 봉하는 열쇠를 나중에 넣기 ───────────────────
async function keyLater(s) {
  const key = { AUDIT_SECRET: 'added-later' }
  await s.room(await s.boss(), { title: '열쇠가 없던 때' })
  await s.stop()
  await s.start(key)
  const boss = await s.boss() // 열쇠를 넣고 켠 뒤에 이미 몇 줄이 쌓여요
  await s.room(boss, { title: '열쇠를 넣은 뒤' })
  const rekey = () => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.mjs', '--rekey-audit'], { env: { ...process.env, DATA_DIR: s.dir, ...key }, encoding: 'utf8' }).stdout
  const intact = async () => (await boss.get('/api/admin/audit')).data.intact
  assert.equal(await intact(), false)
  assert.match(rekey(), /다시 봉했어요/)
  await s.room(boss, { title: '다시 봉한 뒤' })
  assert.equal(await intact(), true)
  assert.match(rekey(), /이미 열쇠로/)
  s.db((d) => {
    const { hash } = d.prepare('SELECT hash FROM audit ORDER BY id DESC').get()
    d.prepare('INSERT INTO audit(at,action,detail,hash) VALUES(1,?,?,?)').run('꾸민 줄', '{}', createHash('sha256').update(`${hash}|1|꾸민 줄|{}`).digest('hex'))
  })
  assert.match(rekey(), /다시 봉하지 않았어요/)
  ok('쓰던 중에 기록 열쇠를 넣어도 켜 둔 채로 다시 봉할 수 있고, 열쇠 없이 끼워 넣은 줄은 받아 주지 않아요')
}

// ── 8. 자리에 있는 사람 ───────────────────────────────────
async function present(s) {
  const boss = await s.boss()
  const state = async (r) => (await boss.get(`/api/admin/rooms/${r.id}`)).data.items[0]
  const closed = async (r) => {
    for (let k = 0; k < 120 && (await state(r)).status === 'open'; k++) await sleep(100)
    return (await state(r)).reason
  }
  /** 실시간 연결을 걸어 두기 */
  const listen = async (who, r, more = '') => (await fetch(`${s.base}/api/events?room=${r.code}${more}`, { headers: { cookie: who.cookie() }, signal: stop.signal })).status
  const stop = new AbortController()
  const pickFirst = async (who, r) => status(who.post('/api/vote', { item: (await state(r)).id, options: [(await state(r)).options[0].id] }), 200)

  const blocked = await s.room(boss, { title: '실시간 연결이 막힌 곳', grace: 3 })
  await status(boss.post(`/api/admin/items/${await s.item(boss, blocked, { title: '점심' })}/open`), 200)
  const [quick, slow] = [await s.joined(blocked), await s.joined(blocked)]
  await pickFirst(quick, blocked)
  await sleep(1000)
  await status(slow.get('/api/me'), 200) // 화면은 4초마다 읽어요
  await sleep(4500)
  assert.equal((await state(blocked)).status, 'open', '고르는 중인 사람이 있는데 마감됐어요')
  assert.equal(await closed(blocked), '모두 픽함') // 더 읽지 않으면 나간 것으로 봐요
  ok('실시간 연결이 안 되어 읽기만 하는 사람도 자리에 있는 사람이에요 (고르는 중에 ‘모두 픽함’ 으로 마감되지 않아요)')

  const { h, id, code } = await s.hostRoom({ title: '방장도 참여해 본 방', grace: 3 })
  await status(h.post(`/api/admin/items/${await s.item(h, { id }, { title: '점심' })}/open`), 200)
  await status(h.post('/api/join', { room: code }), 200)
  assert.equal(await listen(h, { code }, '&host=1'), 200)
  const v = await s.joined({ code })
  for (let k = 0; k < 5; k++) assert.equal(await listen(v, { code }, '&host=1'), 200)
  assert.equal(await listen(v, { code }, '&host=1'), 429)
  await pickFirst(v, { id })
  assert.equal(await closed({ id }), '모두 픽함', '참여 화면을 닫은 방장을 계속 기다려요')
  stop.abort()
  ok('방장이 같은 브라우저로 참여해 봤어도 진행 화면은 참여자로 세지 않아요 (참여자가 흉내 내도 창 다섯 개 제한은 그대로)')
}

/** 모두 돌리고 지나간 개수를 돌려줘요 */
export async function checkMore() {
  const all = await Promise.allSettled([backups, logins, rooms, tickets, strain, firstBoot, keyLater, present].map((fn, i) => server(i, fn === keyLater ? { AUDIT_SECRET: '' } : {}, fn))) // 하나가 걸려도 나머지 서버까지 다 끄고 알려요
  for (const r of all) if (r.status === 'rejected') throw r.reason
  return n
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) console.log(`\n✓ 더한 검사 ${await checkMore()}개를 모두 지나갔어요`)
