// 화면 시험 (1.1.0 에서 더한 것): 화면을 임시로 빌드해 따로 띄운 서버에서, 서로 상관없는 묶음을 동시에 눌러 봐요.
// npm run e2e 가 e2e.mjs 와 함께 불러요. 이것만 돌리려면: node --disable-warning=ExperimentalWarning scripts/e2e-more.mjs
import { chromium } from 'playwright-core'
import { build } from 'vite'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { server, status } from './check-more.mjs'

const PC = { viewport: { width: 1280, height: 860 } }
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
let n = 0
const ok = (t) => console.log(`  ✓ 더한 화면 ${++n}. ${t}`)
const button = (p, name) => p.getByRole('button', { name, exact: true })
const pick = (p, label) => p.locator('.row', { hasText: label }).locator('input').check()
const roomTitle = (p, t) => p.locator('.m-room strong, .bar-room strong', { hasText: t }).waitFor()

// ── QR 로 다른 방에 ──
async function qr(s, open) {
  const boss = await s.boss()
  const [a, b] = [await s.room(boss, { title: '지난주 모임' }), await s.room(boss, { title: '오늘 모임' })]
  const joined = async (r) => (await boss.get(`/api/admin/rooms/${r.id}`)).data.joined
  for (const [name, device] of [['휴대폰', { ...PHONE, viewport: { width: 360, height: 640 } }], ['PC', PC]]) {
    const p = await open(`QR ${name}`, device)
    const scan = (code) => p.goto(`${s.base}/?room=${code}`)
    await scan(a.code)
    await roomTitle(p, '지난주 모임')
    await scan(b.code)
    await p.getByText('지금은 ‘지난주 모임’ 방에 들어와 있어요').waitFor()
    const { top, below } = await p.locator('.join').evaluate((e) => ({ top: e.getBoundingClientRect().top, below: innerHeight - e.getBoundingClientRect().bottom }))
    assert.ok(top >= 0 && below >= 0, `${name}: 물음과 두 단추가 내리지 않아도 보여야 해요 (위 ${top}, 아래 ${below})`)
    await button(p, '지금 방에 남기').click()
    await roomTitle(p, '지난주 모임')
    assert.equal(new URL(p.url()).search, '')
    await scan(b.code)
    await button(p, '새 방으로 옮기기').click()
    await roomTitle(p, '오늘 모임')
    assert.equal(new URL(p.url()).search, '')
    await scan('999999') // 없는 방
    await button(p, '새 방으로 옮기기').click()
    await p.getByText('없는 방 번호예요').waitFor()
    await button(p, '‘오늘 모임’ 방으로 돌아가기').click()
    await roomTitle(p, '오늘 모임')
    await scan(b.code) // 지금 방의 QR 을 또 찍으면 묻지 않아요
    await roomTitle(p, '오늘 모임')
    await scan(a.code)
    await button(p, '새 방으로 옮기기').click()
    await roomTitle(p, '지난주 모임')
  }
  assert.deepEqual([await joined(a), await joined(b)], [2, 2], '오가도 같은 사람')
  ok('QR 로 다른 방: 옮길지 먼저 묻고, 남거나 옮기거나 돌아올 수 있어요 (휴대폰 · PC, 오가도 한 사람)')

  const p = await open('끝난 방', PHONE)
  await p.goto(`${s.base}/?room=${a.code}`)
  await roomTitle(p, '지난주 모임')
  await status(boss.post(`/api/admin/rooms/${a.id}/close`), 200)
  await p.getByRole('heading', { name: 'My Pick 이 모두 끝났어요' }).waitFor()
  await p.goto(`${s.base}/?room=${b.code}`)
  await roomTitle(p, '오늘 모임')
  ok('지난 방이 끝났으면 묻지 않고 바로 새 방으로 들어가요')

  const strict = await s.room(boss, { title: '코드 방', mode: 'strict' })
  await status(boss.post(`/api/admin/rooms/${strict.id}/codes`, { count: 2 }), 200)
  const [used, fresh] = (await boss.get(`/api/admin/rooms/${strict.id}/codes`)).data.codes.map((c) => c.code)
  await s.joined(strict, { entryCode: used })
  const late = await open('쓴 코드', PHONE)
  await late.goto(`${s.base}/m?room=${strict.code}&code=${used}`)
  await late.locator('.error').waitFor()
  await late.getByLabel('입장 코드').fill(fresh)
  await button(late, '들어가기').click()
  await roomTitle(late, '코드 방')
  ok('이미 쓴 코드가 든 QR 로 와도, 코드를 고쳐 넣을 칸이 나와요')
}

// ── 같은 브라우저의 여러 탭 ──
async function tabs(s, open) {
  const boss = await s.boss()
  const [a, b] = [await s.room(boss, { title: '가 방' }), await s.room(boss, { title: '나 방' })]
  const id = await s.item(boss, b, { title: '점심', options: ['김밥', '라면'] })
  const joined = async (r) => (await boss.get(`/api/admin/rooms/${r.id}`)).data.joined
  const one = await open('첫 탭', PHONE)
  const [two, again] = [await one.context().newPage(), await one.context().newPage()]
  await one.goto(`${s.base}/m?room=${a.code}`)
  await roomTitle(one, '가 방')
  await again.goto(`${s.base}/m?room=${a.code}`) // 지금 방의 QR 을 또 찍은 탭
  await again.waitForURL(`${s.base}/m`)
  await two.goto(`${s.base}/m?room=${b.code}`)
  const ask = two.getByText('새로 찍은 방으로 옮길까요?')
  await ask.waitFor()
  const read = two.waitForResponse((r) => r.url().endsWith('/api/me'))
  await status(boss.post(`/api/admin/rooms/${a.id}/close`), 200)
  await read
  await one.getByRole('heading', { name: 'My Pick 이 모두 끝났어요' }).waitFor()
  await two.waitForTimeout(800)
  assert.deepEqual([await ask.count(), await joined(b)], [1, 0], '답하지 않았는데 옮겼어요')
  await button(two, '새 방으로 옮기기').click()
  for (const p of [two, one, again]) await p.locator('.m-room strong', { hasText: '나 방' }).waitFor({ timeout: 4000 })
  assert.equal(await joined(b), 1)
  ok('한 휴대폰의 여러 탭: 답하지 않은 물음은 저절로 옮기지 않고, 옮기면 다른 탭도 바로 따라가요')

  await status(boss.post(`/api/admin/items/${id}/open`), 200)
  await one.locator('.ballot').waitFor()
  await pick(two, '김밥')
  await button(two, '픽하기').click()
  await button(two, '픽 확정').click()
  await one.getByRole('heading', { name: '픽했어요' }).waitFor({ timeout: 4000 })
  ok('한 탭에서 픽하면 다른 탭도 바로 ‘픽했어요’ 로 바뀌어요')
}

// ── 두 번 누르기 · 다시 붙기 ──
async function hurry(s, open) {
  const boss = await s.boss()
  const room = await s.room(boss, { title: '급한 손' })
  const id = await s.item(boss, room, { title: '점심', options: ['김밥', '라면'] })
  await status(boss.post(`/api/admin/items/${id}/open`), 200)
  const voted = async () => (await boss.get(`/api/admin/rooms/${room.id}`)).data.items[0].voted
  const [p, q] = [await open('두 번 톡톡', PHONE), await open('길게 누른 Enter', PC)]
  for (const [page, path] of [[p, '/m'], [q, '/']]) {
    await page.goto(`${s.base}${path}?room=${room.code}`)
    await pick(page, '김밥')
  }
  await p.evaluate(() => {
    // 0.25초 간격은 화면 안의 시계로 재요 (시험하는 컴퓨터가 바빠도 벌어지지 않게)
    const press = (t) => [...document.querySelectorAll('.ballot button')].find((e) => e.innerText.trim() === t).click()
    press('픽하기')
    return new Promise((done) => setTimeout(() => done(press('픽 확정')), 250))
  })
  await button(q, '픽하기').focus()
  for (let k = 0; k < 12; k++) await q.keyboard.down('Enter').then(() => q.waitForTimeout(40)) // 누르고 있으면 브라우저가 거듭 눌러요
  await q.keyboard.up('Enter')
  await p.waitForTimeout(500)
  assert.equal(await voted(), 0, '묻는 말을 읽기도 전에 확정됐어요')
  await button(p, '픽 확정').click()
  await p.getByRole('heading', { name: '픽했어요' }).waitFor()
  ok('‘픽하기’를 두 번 톡톡 누르거나 Enter 를 누르고 있어도, 확인 없이 확정되지 않아요')

  // 서버를 다시 켜는 동안 앞단이 502 를 주거나, 창을 너무 많이 열어 429 를 받은 것처럼
  const r = await open('다시 붙기', PHONE)
  const seen = { stream: 0, read: 0 }
  r.on('request', (x) => (x.url().endsWith('/api/me') ? seen.read++ : 0))
  await r.route('**/api/events**', (x) => (++seen.stream > 2 ? x.continue() : x.fulfill({ status: 502, body: '' })))
  const next = await s.room(boss, { title: '다시 붙는 방' })
  const dinner = await s.item(boss, next, { title: '저녁' })
  await r.goto(`${s.base}/m?room=${next.code}`)
  await roomTitle(r, '다시 붙는 방')
  const before = seen.read
  for (let k = 0; k < 150 && seen.stream < 3; k++) await r.waitForTimeout(100)
  assert.ok(seen.stream === 3 && seen.read > before, `실시간 연결 ${seen.stream}번 · 그사이 읽기 ${seen.read - before}번`)
  await r.waitForTimeout(500)
  await status(boss.post(`/api/admin/items/${dinner}/open`), 200)
  await r.locator('.ballot').waitFor({ timeout: 2500 })
  assert.equal(await r.locator('.offline').count(), 0)
  ok('실시간 연결이 거절돼도 포기하지 않고 다시 붙고, 그동안에도 화면은 이어져요')
}

// ── 고르기 전에 마감된 사람 ──
async function late(s, open) {
  const boss = await s.boss()
  await Promise.all(
    [[false, '주제는 마감돼서 픽하지 못했어요', '픽하기', '픽 확정'], [true, '주제는 끝나서 못 골랐어요', '이걸로 할래요', '네, 정했어요']].map(async ([easy, text, go, sure]) => {
      const room = await s.room(boss, { title: '늦은 사람', easy })
      const [one, two] = [await s.item(boss, room, { title: '점심' }), await s.item(boss, room, { title: '저녁' })]
      const [slow, quick] = [await open('늦은 사람', PHONE), await open('고른 사람', PHONE)]
      for (const p of [slow, quick]) {
        await p.goto(`${s.base}/m?room=${room.code}`)
        await roomTitle(p, '늦은 사람')
      }
      await status(boss.post(`/api/admin/items/${one}/open`), 200)
      await pick(slow, '가') // 고르기만 하고 ‘픽하기’는 안 눌러요
      await pick(quick, '가')
      await button(quick, go).click()
      await button(quick, sure).click()
      await quick.locator('.done').waitFor()
      await status(boss.post(`/api/admin/items/${one}/close`), 200)
      await slow.getByText(`‘점심’ ${text}`).waitFor()
      await quick.locator('.wait').waitFor()
      assert.equal(await quick.locator('.missed').count(), 0)
      await status(boss.post(`/api/admin/items/${two}/open`), 200)
      await slow.getByRole('heading', { name: '저녁' }).waitFor()
      assert.equal(await slow.locator('.missed').count(), 0)
    }),
  )
  ok('고르기만 하고 마감된 사람에게는 못 골랐다고 알려요 (고른 사람에게는 안 나오고, 다음 주제가 열리면 사라져요)')
}

// ── 목록과 다른 순서로 마감 · 리모컨 ──
async function order(s, open) {
  const boss = await s.boss()
  const [room, other] = [await s.room(boss, { title: '순서 방' }), await s.room(boss, { title: '다른 방' })]
  const [first, , third] = [await s.item(boss, room, { title: '첫째', options: ['바다', '산'], rule: 'majority' }), await s.item(boss, room, { title: '둘째' }), await s.item(boss, room, { title: '셋째' })]
  await status(boss.post(`/api/admin/rooms/${other.id}/cohost`, { password: 'co-secret-1' }), 200)
  await status(boss.post('/api/host/login', { room: other.code, hostPassword: 'co-secret-1' }), 200) // 같은 브라우저에 다른 방의 진행자로도 들어와 있어요
  const v = await s.joined(room)
  for (const id of [third, first]) for (const what of ['open', 'close']) await status(boss.post(`/api/admin/items/${id}/${what}`), 200)
  s.db((d) => {
    const at = (h, m) => new Date(`2026-12-20T${h}:${m}:00+09:00`).getTime()
    d.prepare('UPDATE items SET opened_at=?, closed_at=? WHERE id=?').run(at(14, '00'), at(14, '05'), third)
    d.prepare('UPDATE items SET opened_at=?, closed_at=? WHERE id=?').run(at(15, '00'), at(15, '10'), first)
  })
  const { screenKey, observerKey } = (await boss.get(`/api/admin/rooms/${room.id}`)).data.admin
  const [big, watch, person, remote, ad] = await Promise.all([open('큰 화면', PC), open('지켜보기', PC), open('참여자', PC, v), open('리모컨', PHONE, boss), open('방 화면', PC, boss)])
  await Promise.all([
    big.goto(`${s.base}/screen/${room.code}?k=${screenKey}`).then(() => big.getByRole('heading', { name: '첫째' }).waitFor()),
    watch.goto(`${s.base}/observe/${room.code}?k=${observerKey}`).then(() => watch.locator('.watch-done h3').first().waitFor()),
    person.goto(`${s.base}/`).then(() => person.locator('.past h3').first().waitFor()),
    remote.goto(`${s.base}/remote#room-${room.id}`).then(() => remote.locator('.remote-last strong').first().waitFor()),
    ad.goto(`${s.base}/admin#room-${room.id}`).then(() => ad.getByRole('heading', { name: '순서 방', exact: true }).waitFor()),
  ])
  assert.deepEqual(await watch.locator('.watch-done h3').allInnerTexts(), ['첫째', '셋째'])
  assert.deepEqual(await person.locator('.past h3').allInnerTexts(), ['첫째', '셋째'])
  assert.equal(await remote.locator('.remote-last > strong').innerText(), '첫째')
  assert.match(await person.locator('.verdict').innerText(), /‘바다’ 쪽이 픽한 사람의 절반을 넘으면 통과/)
  assert.match(await ad.locator('.minutes dl').textContent(), /2026년 12월 20일 오후 2:00 ~ 2026년 12월 20일 오후 3:10/)
  ok('목록과 다른 순서로 마감해도 큰 화면 · 지켜보기 · 참여자 · 리모컨 · 결과 정리가 마지막 주제를 맞게 보여 줘요')

  assert.equal(await remote.locator('.remote header strong').innerText(), '순서 방')
  await remote.goto('about:blank')
  await remote.goto(`${s.base}/remote#room-99999`) // 진행할 수 없는 방이면 들어와 있는 방으로
  await remote.locator('.remote header strong', { hasText: '다른 방' }).waitFor()
  ok('리모컨은 주소에 적힌 방을 조종해요 (다른 방의 진행자로 들어와 있어도)')
}

// ── 쓰던 중에 로그인이 풀리면 ──
async function signedOut(s, open) {
  const boss = await s.boss()
  const room = await s.room(boss, { title: '보던 방' })
  await Promise.all(
    ['한눈에', '방 목록', '통계', '신고', '설정', '기록', '관리자'].map(async (name) => {
      const p = await open(`로그인 풀림 ${name}`, PC, boss)
      await p.goto(`${s.base}/admin`)
      await p.getByRole('heading', { name: '한눈에 보기' }).waitFor()
      await p.context().clearCookies()
      await p.locator('.ad-tab', { hasText: name }).click()
      await p.getByText('로그인이 풀렸어요').waitFor()
    }),
  )
  const p = await open('로그인 풀림 방', PC, boss)
  await p.goto(`${s.base}/admin#room-${room.id}`)
  await p.getByRole('heading', { name: '보던 방' }).waitFor()
  await p.context().clearCookies()
  await button(p, '입장 마감').click({ timeout: 2000 }).catch(() => {}) // 화면이 먼저 알아채 로그인 칸으로 바뀌었을 수도 있어요
  await p.getByText('로그인이 풀렸어요').waitFor()
  await p.getByLabel('아이디').fill('boss')
  await p.getByLabel('비밀번호', { exact: true }).fill('correct-horse-1')
  await button(p, '로그인').click()
  await p.getByRole('heading', { name: '보던 방' }).waitFor()
  ok('로그인이 풀리면 어느 화면에서든 로그인 칸이 나오고, 다시 로그인하면 보던 방으로 돌아와요')

  await status(boss.post(`/api/admin/rooms/${room.id}/cohost`, { password: 'co-secret-1' }), 200)
  const co = await open('공동 진행자', PC)
  await co.goto(`${s.base}/host`)
  await co.getByLabel('방 번호').fill(room.code)
  await co.getByLabel(/방장 비밀번호/).fill('co-secret-1')
  await button(co, '들어가기').click()
  await co.getByRole('heading', { name: '보던 방' }).waitFor()
  // 넓은 종이(가로 A4 · A3)에 인쇄해도 방장 화면의 두 칸 짜임이 종이에 걸리지 않아요
  await co.emulateMedia({ media: 'print' })
  assert.ok(await co.locator('.room-top').evaluate((el) => el.clientWidth > innerWidth * 0.9), '방장 화면 인쇄가 종이 폭을 다 못 써요')
  await co.emulateMedia({ media: null })
  await status(boss.post(`/api/admin/rooms/${room.id}/cohost`, { password: 'co-secret-2' }), 200)
  await button(co, '입장 마감').click({ timeout: 2000 }).catch(() => {})
  await co.getByText('로그인이 풀렸어요').waitFor()
  ok('공동 진행자 비밀번호를 바꾸면, 들어와 있던 화면은 다시 들어가기로 바뀌어요')

  const both = await s.boss()
  const mine = (title) => status(both.post('/api/host/create', { title, mode: 'simple', seconds: 0, hostPassword: 'host-secret' }), 200)
  await mine('첫 방')
  const admin = await open('관리자이면서 방장', PC, both)
  await admin.goto(`${s.base}/admin`)
  await admin.getByRole('heading', { name: '한눈에 보기' }).waitFor()
  await admin.context().clearCookies({ name: 'mp_admin' })
  await admin.locator('.ad-tab', { hasText: '방 목록' }).click()
  await admin.getByText('로그인이 풀렸어요').waitFor()
  await admin.goto(`${s.base}/host`)
  await admin.getByRole('heading', { name: '첫 방' }).waitFor()
  await mine('둘째 방') // 다른 탭에서 새 방을 만들면 방장 로그인은 그 방으로 옮겨 가요
  await admin.context().addCookies([{ name: 'mp_host', value: both.jar.mp_host, url: s.base }])
  await button(admin, '입장 마감').click()
  await admin.getByText('로그인이 풀렸어요').waitFor()
  assert.equal(await admin.getByText('둘째 방').count(), 0)
  ok('방장 로그인이 남아 있어도 관리자 로그인이 풀리면 로그인 칸이 나오고, 방장 화면은 말없이 다른 방으로 바뀌지 않아요')
}

// ── 연결이 끊긴 채 시작 ──
async function offline(s, open) {
  const boss = await s.boss()
  const room = await s.room(boss, { title: '끊긴 방' })
  const v = await s.joined(room)
  await Promise.all(
    [
      ['/admin', '**/api/admin/session', boss, '한눈에 보기'],
      ['/admin', '**/api/admin/defaults', boss, '한눈에 보기'],
      ['/new', '**/api/org', null, '방을 만들기 전에 읽어 주세요'],
      ['/host', '**/api/host/session', null, '방장으로 들어가기'],
      ['/', '**/api/me', null, '방 들어가기'],
      ['/', '**/api/me', v, '다음 주제를 기다리고 있어요'],
    ].map(async ([path, first, who, heading]) => {
      const p = await open(`첫 요청 끊김 ${path}`, PC, who)
      let cut = 0
      await p.route(first, (r) => (cut++ ? r.continue() : r.abort()))
      await p.goto(s.base + path)
      await p.locator('.loading').waitFor()
      await p.getByRole('heading', { name: heading }).waitFor()
      assert.ok(cut > 1)
    }),
  )
  ok('첫 요청이 끊겨도 흰 화면 · 엉뚱한 첫 화면 없이, 저절로 다시 물어 이어져요')

  const p = await open('조각 끊김', PC, boss)
  await p.route('**/assets/Admin-*.js', (r) => r.abort())
  await p.goto(`${s.base}/admin`)
  await p.getByRole('heading', { name: '화면을 불러오지 못했어요' }).waitFor()
  await p.unroute('**/assets/Admin-*.js')
  await button(p, '다시 불러오기').click()
  await p.getByRole('heading', { name: '한눈에 보기' }).waitFor()
  const q = await open('처음부터 끊김', PHONE)
  await q.route('**/assets/index-*.js', (r) => r.abort())
  await q.goto(`${s.base}/m`)
  await q.getByRole('link', { name: '다시 불러와' }).waitFor()
  const shown = () => q.locator('.boot').evaluate((x) => getComputedStyle(x).opacity)
  for (let i = 0; i < 80 && (await shown()) !== '1'; i++) await q.waitForTimeout(100)
  assert.equal(await shown(), '1')
  ok('화면 파일을 못 받으면 흰 화면 대신 다시 불러오기가 나와요')
}

// ── 방 화면의 일들 ──
async function tools(s, open) {
  const boss = await s.boss()
  const room = await s.room(boss, { title: '일하는 방', password: 'abcd' })
  const view = async () => (await boss.get(`/api/admin/rooms/${room.id}`)).data
  const ids = []
  for (const title of ['하나', '둘', '셋']) ids.push(await s.item(boss, room, { title }))
  s.db((d) => d.prepare('UPDATE items SET quorum=50, open_at=?, close_at=? WHERE id=?').run(Date.now() - 3_600_000, Date.now() - 60_000, ids[2]))
  const p = await open('방 화면', PC, boss)
  await p.goto(`${s.base}/admin#room-${room.id}`)
  const card = (t) => p.locator('.item', { has: p.getByRole('heading', { name: t, exact: true }) })
  await card('셋').getByText('여는 때가 지났어요').waitFor()
  await card('셋').getByText('마감 때도 지나서').waitFor()
  ok('지난 예약은 ‘저절로 열려요’ 대신 무엇을 기다리는지 알려 줘요')

  const drag = async (from, to, drop = true) => {
    const fire = (t, type) => card(t).dispatchEvent(type, { dataTransfer: data })
    const data = await p.evaluateHandle(() => new DataTransfer())
    await fire(from, 'dragstart')
    if (drop) for (const type of ['dragover', 'drop']) await fire(to, type)
    await fire(from, 'dragend')
  }
  const titles = async (want) => {
    for (let i = 0; i < 40 && (await p.locator('.item h3').allInnerTexts()).join() !== want; i++) await p.waitForTimeout(50)
    assert.equal((await p.locator('.item h3').allInnerTexts()).join(), want)
  }
  await titles('하나,둘,셋')
  await drag('하나', '셋')
  await titles('둘,셋,하나')
  await drag('둘', '셋')
  await titles('셋,둘,하나')
  await drag('하나', '셋')
  await titles('하나,셋,둘')
  let saved
  const saving = new Promise((r) => (saved = r))
  await p.route('**/order', async (r) => (await saving, r.continue()))
  await drag('하나', '셋')
  await p.locator('.item[draggable=true]').first().waitFor({ state: 'detached' }) // 저장하는 동안 또 끌면 먼저 옮긴 것이 없던 일이 돼요
  saved()
  await titles('셋,하나,둘')
  await p.unroute('**/order')
  await p.locator('.item[draggable=true]').first().waitFor()
  await drag('하나', '셋')
  await titles('하나,셋,둘')
  await drag('하나', '', false)
  assert.equal(await p.locator('.item-dragging').count(), 0)
  ok('끌어서 맨 아래 · 바로 아래 · 맨 위로 옮겨지고, 저장하는 동안에는 또 끌 수 없고, 다른 곳에 놓으면 흐린 채로 남지 않아요')

  const memo = card('하나').locator('.memo textarea')
  const memoOf = async () => (await view()).items.find((x) => x.id === ids[0]).memo
  await card('하나').getByText('진행자 메모').click()
  const sent = []
  await p.route(`**/api/admin/items/${ids[0]}/memo`, async (r) => {
    sent.push(r.request().postDataJSON().memo)
    if (sent.length === 1) await p.waitForTimeout(400) // 첫 저장만 망에서 늦어져요. 둘이 같이 나가면 뒤바뀌어 닿아 지운 글이 남아요
    await r.continue()
  })
  await memo.fill('비밀 메모')
  await memo.blur()
  await memo.fill('')
  await memo.blur()
  for (let i = 0; i < 60 && sent.length < 2; i++) await p.waitForTimeout(50)
  await p.waitForTimeout(500)
  assert.deepEqual(sent, ['비밀 메모', ''])
  assert.equal(await memoOf(), '')
  await p.unroute(`**/api/admin/items/${ids[0]}/memo`)
  await p.route(`**/api/admin/items/${ids[0]}/memo`, (r) => r.abort())
  await memo.fill('못 가는 메모')
  await memo.blur()
  await p.getByText('메모를 저장하지 못했어요').waitFor()
  await p.unroute(`**/api/admin/items/${ids[0]}/memo`)
  await memo.focus()
  await memo.blur() // 그대로 다시 벗어나면 한 번 더 저장해요
  for (let i = 0; i < 60 && !(await memoOf()); i++) await p.waitForTimeout(50)
  assert.equal(await memoOf(), '못 가는 메모')
  ok('메모: 적었다 바로 지워도 지운 대로 남고, 저장이 안 되면 알려 주고 다시 저장해요')

  await p.locator('.room-tabs').getByRole('button', { name: '설정' }).click()
  await p.getByText('방 설정 바꾸기').click()
  await p.getByLabel('방 이름').fill('저장하지 않은 이름')
  await button(p, '비밀번호 없애기').click()
  await p.getByText('방 비밀번호를 없앴어요').waitFor()
  await p.getByText('(지금 없어요').waitFor()
  assert.deepEqual([(await view()).room.needPass, (await view()).room.title], [false, '일하는 방'])
  assert.equal(await button(p, '비밀번호 없애기').count(), 0)
  ok('방 비밀번호 없애기: 비밀번호만 없애고, 고치던 다른 칸은 저장하지 않아요')

  await status(boss.put(`/api/admin/rooms/${room.id}`, { title: '일하는 방', seconds: 0, grace: 20, closeAll: false, capacity: 90 }), 200) // 그사이 다른 기기에서 바꾼 것
  const capacity = p.getByLabel('정원 (0이면 제한 없음)')
  for (let k = 0; k < 50 && (await capacity.inputValue()) !== '90'; k++) await p.waitForTimeout(100)
  await p.getByLabel('방 이름').fill('일하는 방')
  await p.getByLabel(/접속이 끊긴 사람을 기다리는 시간/).fill('25')
  await button(p, '설정 저장').click()
  await p.getByText('방 설정을 저장했어요').waitFor()
  assert.deepEqual([(await view()).admin.closeAll, (await view()).admin.capacity, (await view()).admin.grace], [false, 90, 25])
  ok('방 설정: 다른 기기에서 바꾼 것을 옛 값으로 덮어 저장하지 않아요')

  await status(boss.put(`/api/admin/items/${ids[2]}`, { title: '셋', options: ['가', '나'], seconds: 0, quorum: 50 }), 200)
  const v = await open('참여자', PHONE)
  await v.goto(`${s.base}/m?room=${room.code}`)
  await roomTitle(v, '일하는 방')
  await p.locator('.room-tabs').getByRole('button', { name: '진행' }).click()
  await button(p, '방 끝내기').click()
  await v.getByRole('heading', { name: 'My Pick 이 모두 끝났어요' }).waitFor()
  await button(p, '방 다시 열기').click()
  await p.getByText('방을 다시 열었어요').waitFor()
  await v.getByRole('heading', { name: '다음 주제를 기다리고 있어요' }).waitFor()
  await button(p, '입장 마감').click()
  await button(p, '입장 다시 열기').waitFor()
  await button(p, '방 끝내기').click()
  const remote = await open('리모컨', PHONE, boss)
  await remote.goto(`${s.base}/remote#room-${room.id}`)
  await button(remote, '방 다시 열기').click()
  await remote.getByText('입장은 마감된 채예요').waitFor()
  await v.getByRole('heading', { name: '다음 주제를 기다리고 있어요' }).waitFor()
  ok('끝낸 방 다시 열기: 방 화면 · 리모컨에서. 있던 사람은 그대로 이어지고, 마감해 둔 입장은 마감된 채예요')

  const maker = await open('방 만들기', PC)
  await maker.goto(`${s.base}/new`)
  await maker.getByText('모두 읽었어요').click()
  await button(maker, '방 만들러 가기').click()
  await maker.getByLabel('방 이름').fill('느린 망에서 만든 방')
  await maker.getByLabel(/방장 비밀번호/).fill('host-secret')
  await maker.route('**/host', (r) => setTimeout(() => r.continue(), 1500))
  await maker.evaluate(() => [0, 500, 1000].forEach((ms) => setTimeout(() => [...document.querySelectorAll('form button')].find((e) => e.innerText.trim() === '방 만들기')?.click(), ms)))
  await maker.getByRole('heading', { name: '느린 망에서 만든 방' }).waitFor()
  assert.equal((await boss.get('/api/admin/rooms')).data.rooms.filter((r) => r.title === '느린 망에서 만든 방').length, 1)
  ok('느린 망에서 ‘방 만들기’를 거듭 눌러도 방은 하나만 생겨요')

  const strict = await s.room(boss, { title: '코드 방', mode: 'strict' })
  await status(boss.post(`/api/admin/rooms/${strict.id}/codes`, { count: 1 }), 200)
  const { code } = (await boss.get(`/api/admin/rooms/${strict.id}/codes`)).data.codes[0]
  await s.joined(strict, { entryCode: code })
  await p.goto('about:blank')
  await p.goto(`${s.base}/admin#room-${strict.id}`)
  await p.locator('.room-tabs').getByRole('button', { name: '준비' }).click()
  await p.getByLabel('쓴 코드 다시 열기').fill(`${code.slice(0, 4)}-${code.slice(4)}`)
  await button(p, '다시 열기').click()
  await p.getByText(`${code.slice(0, 4)}-${code.slice(4)} 코드를 다시 열었어요`).waitFor()
  ok('종이에 적힌 대로 줄표를 넣어도 알림에 코드가 바르게 나와요')
}

// ── 여러 방 한꺼번에 ──
async function many(s, open) {
  const boss = await s.boss()
  const made = {}
  for (const title of ['묶음 픽중', '묶음 쉬는중', '묶음 끝남', '묶음 지워짐', '가려진 방']) made[title] = await s.room(boss, { title })
  await status(boss.post(`/api/admin/items/${await s.item(boss, made['묶음 픽중'], { title: '주제' })}/open`), 200)
  await status(boss.post(`/api/admin/rooms/${made['묶음 끝남'].id}/close`), 200)
  const of = async (title) => (await boss.get('/api/admin/rooms')).data.rooms.find((r) => r.id === made[title].id)
  const p = await open('여러 방', PC, boss)
  await p.goto(`${s.base}/admin`)
  await button(p, '방 목록').click()
  for (const title of Object.keys(made)) await p.getByLabel(`${title} 고르기`).check()
  await p.getByLabel('방 찾기').fill('묶음') // 찾기로 가려진 방은 고른 것에서 빠져요
  await p.getByText('4개 골랐어요').waitFor()
  await status(boss.del(`/api/admin/rooms/${made['묶음 지워짐'].id}`), 200) // 그 사이 다른 관리자가 지운 방
  await button(p, '고른 방 끝내기').click()
  assert.match(await p.evaluate(() => window.asked), /고른 방 3개를 끝낼까요\?[^]*지금 픽 받는 방 1개는 바로 마감돼요/)
  await p.getByText('방 2개를 끝냈어요').waitFor()
  await p.getByText('방 1개는 하지 못했어요. 없는 방이에요').waitFor()
  assert.deepEqual([(await of('묶음 픽중')).closed, (await of('묶음 쉬는중')).closed, (await of('가려진 방')).closed], [true, true, false])
  ok('여러 방 끝내기: 하나가 안 돼도 나머지는 끝내고 알려 줘요. 찾기로 가려진 방은 건드리지 않아요')

  await status(boss.post(`/api/admin/rooms/${made['묶음 쉬는중'].id}/reopen`), 200)
  await p.reload()
  await button(p, '방 목록').click()
  for (const title of ['묶음 픽중', '묶음 쉬는중', '묶음 끝남']) await p.getByLabel(`${title} 고르기`).check()
  await button(p, '고른 방 보관하기').click()
  assert.match(await p.evaluate(() => window.asked), /고른 방 3개를 보관함으로 옮길까요\?[^]*아직 끝나지 않은 방 1개는 끝내고 옮겨요/)
  await p.getByText('방 3개를 보관했어요').waitFor()
  assert.deepEqual([(await of('묶음 픽중')).archived, (await of('묶음 쉬는중')).archived, (await of('묶음 끝남')).archived, (await of('가려진 방')).archived], [true, true, true, false])
  await button(p, '보관함').click()
  await p.getByLabel('묶음 끝남 고르기').check()
  assert.deepEqual([await button(p, '고른 방 끝내기').count(), await button(p, '고른 방 보관하기').count(), await button(p, '고른 방 지우기').count()], [0, 0, 1])
  ok('여러 방 보관하기: 안 끝난 방은 끝내고 옮겨요. 보관함에서는 지우기만 나와요')
}

// ── 휴대폰 브라우저 ──
async function phone(s, open) {
  const boss = await s.boss()
  const room = await s.room(boss, { title: '휴대폰 방' })
  const id = await s.item(boss, room, { title: '소풍' })
  const p = await open('휴대폰', PHONE)
  const parts = []
  p.on('request', (r) => parts.push(new URL(r.url()).pathname))
  await p.goto(`${s.base}/`)
  await p.getByRole('heading', { name: '방 들어가기' }).waitFor()
  assert.equal(new URL(p.url()).pathname, '/m')
  assert.deepEqual(parts.slice(0, parts.indexOf('/m')).filter((x) => x.startsWith('/api/')), [], '떠나는 PC 화면은 요청을 보내지 않아요')
  const bar = () => p.locator('meta[name=theme-color]').getAttribute('content')
  const light = await bar()
  await button(p, '어두운 화면으로 바꾸기').click()
  assert.notEqual(await bar(), light)
  await button(p, '밝은 화면으로 바꾸기').click()
  assert.equal(await bar(), light)
  ok('휴대폰: PC 주소로 들어가면 휴대폰 화면만 불러오고, 밝기를 바꾸면 브라우저의 위 줄도 따라가요')

  await status(boss.post(`/api/admin/items/${id}/open`), 200)
  const v = await s.joined(room)
  await Promise.all(
    [PHONE, { ...PHONE, viewport: { width: 820, height: 1180 } }].map(async (device) => {
      const q = await open(`PC 화면으로 보기 ${device.viewport.width}`, device, v)
      await q.goto(`${s.base}/?view=pc`)
      await q.locator('.row').first().waitFor()
      const { card, over } = await q.evaluate(() => ({ card: document.querySelector('.row').getBoundingClientRect().width / innerWidth, over: document.documentElement.scrollWidth - innerWidth }))
      assert.ok(card > 0.7 && over <= 0, `${device.viewport.width}: 선택지 폭 ${Math.round(card * 100)}% · 옆으로 넘침 ${over}`)
    }),
  )
  ok('휴대폰 · 태블릿에서 ‘PC 화면으로 보기’를 골라도 선택지가 찌그러지지 않아요')

  await status(boss.post(`/api/admin/items/${id}/close`), 200)
  await s.item(boss, room, { title: '열지 않은 주제' })
  await status(boss.post(`/api/admin/rooms/${room.id}/close`), 200)
  const remote = await open('리모컨', PHONE, boss)
  await remote.goto(`${s.base}/remote#room-${room.id}`)
  await remote.getByRole('heading', { name: '끝난 방이에요' }).waitFor()
  ok('끝난 방의 리모컨은 남은 주제가 있어도 끝난 방이라고 알려요')

  const full = await s.room(boss, { title: '입장 마감한 방' })
  const { screenKey } = (await boss.get(`/api/admin/rooms/${full.id}`)).data.admin
  const big = await open('큰 화면', PC)
  await big.goto(`${s.base}/screen/${full.code}?k=${screenKey}`)
  await big.getByText('QR 을 찍거나 방 번호를 넣고').waitFor()
  await status(boss.post(`/api/admin/rooms/${full.id}/lock`, { locked: true }), 200)
  await big.getByText('입장이 마감됐어요').waitFor()
  assert.equal(await big.locator('.sc-join').count(), 0)
  ok('입장을 마감하면 큰 화면도 들어오라는 말 대신 마감됐다고 알려요')
}

/** 모두 돌리고 지나간 개수를 돌려줘요 */
export async function e2eMore(b) {
  const dist = mkdtempSync(join(tmpdir(), 'mypick-ui-'))
  try {
    await build({ logLevel: 'error', build: { outDir: dist, emptyOutDir: true } })
    await server(9, { STATIC_DIR: dist }, async (s) => {
      const problems = []
      const open = async (name, device, who) => {
        const ctx = await b.newContext({ locale: 'ko-KR', timezoneId: 'Asia/Seoul', ...device })
        ctx.setDefaultTimeout(15_000)
        if (who) await ctx.addCookies(Object.entries(who.jar).map(([k, value]) => ({ name: k, value, url: s.base })))
        // 확인 창은 물은 글을 적어 두고 ‘확인’을 눌러 줘요
        await ctx.addInitScript(() => {
          new MutationObserver(() => {
            const d = document.querySelector('dialog.ask[open]')
            if (!d) return
            window.asked = d.innerText
            d.querySelector('.ask-ok').click()
          }).observe(document, { childList: true, subtree: true })
        })
        const page = await ctx.newPage()
        page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|net::ERR|Failed to fetch dynamically/.test(m.text()) && problems.push(`${name}: ${m.text()}`))
        page.on('pageerror', (e) => !/dynamically imported module/.test(e.message) && problems.push(`${name}: ${e.message}`))
        return page
      }
      await Promise.all([qr, tabs, hurry, late, order, signedOut, offline, tools, many, phone].map((fn) => fn(s, open).catch((e) => Promise.reject(new Error(`${fn.name}: ${e.message}`, { cause: e })))))
      assert.deepEqual(problems, [])
    })
  } finally {
    rmSync(dist, { recursive: true, force: true })
  }
  return n
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const b = await chromium.launch({ channel: 'chrome' })
  try {
    console.log(`\n✓ 더한 화면 시험 ${await e2eMore(b)}개를 모두 지나갔어요`)
  } finally {
    await b.close()
  }
}
