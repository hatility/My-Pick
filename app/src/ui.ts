// 화면 곳곳에서 같이 쓰는 작은 도구: 확인 창 · 알림 · 시간 읽기 · 기록 풀어 쓰기.
// 확인 창은 브라우저 기본 창(confirm) 대신 이 사이트의 모양으로 띄워요 (휴대폰에서 주소가 찍힌 회색 창이 뜨지 않게).

/** 화면 안의 확인 창. 첫 줄은 질문, 나머지 줄은 풀이. 누르면 true, 취소 · Esc · 바깥을 누르면 false */
export function ask(message: string, { ok = '확인', danger = false }: { ok?: string; danger?: boolean } = {}): Promise<boolean> {
  // 화면 안 확인 창을 못 띄우는 오래된 브라우저(아이폰 iOS 15.3 이하 등)는 예전 기본 창으로 (단추가 아무 일도 안 하는 일이 없게)
  if (typeof HTMLDialogElement !== 'function' || !('showModal' in HTMLDialogElement.prototype)) return Promise.resolve(window.confirm(message))
  return new Promise((done) => {
    const [head, ...rest] = message.split('\n')
    const d = document.createElement('dialog')
    d.className = 'ask'
    d.setAttribute('aria-labelledby', 'ask-q')
    const q = document.createElement('p')
    q.className = 'ask-q'
    q.id = 'ask-q'
    q.textContent = head
    d.append(q)
    if (rest.length) {
      const note = document.createElement('p')
      note.className = 'ask-note'
      note.textContent = rest.join(' ')
      d.append(note)
    }
    const row = document.createElement('div')
    row.className = 'actions'
    const no = document.createElement('button')
    no.type = 'button'
    no.className = 'btn'
    no.textContent = '취소'
    const yes = document.createElement('button')
    yes.type = 'button'
    yes.className = `btn ${danger ? 'btn-danger-solid' : 'btn-primary'} ask-ok`
    yes.textContent = ok
    row.append(no, yes)
    d.append(row)
    let settled = false
    const end = (v: boolean) => {
      if (settled) return
      settled = true
      d.close()
      d.remove()
      done(v)
    }
    no.addEventListener('click', () => end(false))
    yes.addEventListener('click', () => end(true))
    d.addEventListener('cancel', (e) => (e.preventDefault(), end(false))) // Esc
    d.addEventListener('click', (e) => e.target === d && end(false)) // 바깥(어두운 곳)을 누르면 취소
    document.body.append(d)
    d.showModal()
    ;(danger ? no : yes).focus() // 지우는 일은 ‘취소’에 먼저 손이 가게
  })
}

/** 알려 주기만 하는 창 (단추 하나) */
export function tell(title: string, lines: string[]) {
  if (typeof HTMLDialogElement !== 'function' || !('showModal' in HTMLDialogElement.prototype)) return window.alert([title, ...lines].join('\n'))
  const d = document.createElement('dialog')
  d.className = 'ask'
  const q = document.createElement('p')
  q.className = 'ask-q'
  q.textContent = title
  const list = document.createElement('ul')
  list.className = 'ask-list'
  for (const l of lines) {
    const li = document.createElement('li')
    li.textContent = l
    list.append(li)
  }
  const row = document.createElement('div')
  row.className = 'actions'
  const ok = document.createElement('button')
  ok.type = 'button'
  ok.className = 'btn btn-primary ask-ok'
  ok.textContent = '닫기'
  row.append(ok)
  d.append(q, list, row)
  const end = () => (d.close(), d.remove())
  ok.addEventListener('click', end)
  d.addEventListener('cancel', (e) => (e.preventDefault(), end()))
  d.addEventListener('click', (e) => e.target === d && end())
  document.body.append(d)
  d.showModal()
  ok.focus()
}

/** 잠깐 떴다 사라지는 알림 (복사했어요 · 저장했어요 같은 것). 화면을 읽어 주는 프로그램도 읽어요. */
let shelf: HTMLElement | null = null
export function toast(text: string) {
  if (!shelf || !shelf.isConnected) {
    shelf = document.createElement('div')
    shelf.className = 'toasts'
    shelf.setAttribute('role', 'status')
    shelf.setAttribute('aria-live', 'polite')
    document.body.append(shelf)
  }
  shelf.replaceChildren() // 한 번에 하나만 (빠르게 여러 번 눌러도 쌓이지 않게)
  const t = document.createElement('p')
  t.className = 'toast'
  t.textContent = text
  shelf.append(t)
  setTimeout(() => t.classList.add('toast-out'), 2600)
  setTimeout(() => t.remove(), 3000)
}

/** 초를 사람이 읽는 말로: 90 → ‘1분 30초’, 0 → ‘제한 없음’ */
export const dur = (s: number) => (s <= 0 ? '제한 없음' : s < 60 ? `${s}초` : s % 60 ? `${Math.floor(s / 60)}분 ${s % 60}초` : `${s / 60}분`)

const RULE: Record<string, string> = { none: '없음', majority: '절반 넘게', two_thirds: '3분의 2 이상' }
const WAY: Record<string, string> = { simple: '간편', strict: '엄격' }
type Vote = { label: string; votes: number }
const isVote = (x: unknown): x is Vote => !!x && typeof x === 'object' && 'label' in x && 'votes' in x
const votes = (list: Vote[]) => list.map((o) => `${o.label} ${o.votes}명`).join(' · ')

/** 기록 한 줄의 자세한 내용을 사람이 읽는 말로 (true → 예, majority → 절반 넘게, [{label, votes}] → ‘찬성 18명 · 반대 6명’) */
export function describe(detail: Record<string, unknown>) {
  const out: string[] = []
  for (const [k, v] of Object.entries(detail)) {
    if ((k === '방' || k === '주제') && typeof v === 'number') continue // 안쪽 번호는 사람이 쓸 일이 없어요 (내려받는 기록에는 남아요)
    let s: string
    if (v === null || v === undefined || v === '') s = '없음'
    else if (typeof v === 'boolean') s = v ? '예' : '아니요'
    else if (k === '통과기준' && typeof v === 'string') s = RULE[v] ?? v
    else if (k === '방식' && typeof v === 'string') s = WAY[v] ?? v
    else if (k === '제한시간' && typeof v === 'number') s = dur(v)
    else if ((k === '남은초' || k === '늘린초') && typeof v === 'number') s = dur(v)
    else if ((k === '여는때' || k === '마감때') && typeof v === 'string') s = new Date(v).toLocaleString('ko-KR')
    else if (Array.isArray(v) && v.every(isVote) && v.length && !('title' in (v[0] as object))) s = votes(v as Vote[])
    else if (Array.isArray(v) && v.length && v.every((x) => x && typeof x === 'object' && 'title' in x)) {
      // 지운 방의 마지막 결과: 주제마다 묶어요
      const by = new Map<string, Vote[]>()
      for (const r of v as (Vote & { title: string })[]) {
        const list = by.get(r.title) ?? []
        if (r.label !== null && r.label !== undefined) list.push(r)
        by.set(r.title, list)
      }
      s = [...by].map(([t, list]) => (list.length ? `${t}: ${votes(list)}` : t)).join(' / ')
    } else if (Array.isArray(v)) s = v.map(String).join(', ')
    else if (typeof v === 'object') s = JSON.stringify(v)
    else s = String(v)
    out.push(`${k} ${s}`)
  }
  return out.join(', ')
}

/* ── 코드 입력 칸: 자판이 한글로 되어 있어도 그대로 쳐지게 ──
   입장 코드 · 결과 확인 코드는 영문 대문자와 숫자예요. 휴대폰 외부 자판 앱이나 PC 의 한/영 상태 때문에 한글이 쳐지면
   같은 자리의 영문 글쇠로 바꿔요 (두벌식: ㅁ→A, ㅠ→B, ‘뮻’→ABC). 다른 배열(천지인 등)은 바꾸지 못해요. */
const CHO = ['r', 'R', 's', 'e', 'E', 'f', 'a', 'q', 'Q', 't', 'T', 'd', 'w', 'W', 'c', 'z', 'x', 'v', 'g']
const JUNG = ['k', 'o', 'i', 'O', 'j', 'p', 'u', 'P', 'h', 'hk', 'ho', 'hl', 'y', 'n', 'nj', 'np', 'nl', 'b', 'm', 'ml', 'l']
const JONG = ['', 'r', 'R', 'rt', 's', 'sw', 'sg', 'e', 'f', 'fr', 'fa', 'fq', 'ft', 'fx', 'fv', 'fg', 'a', 'q', 'qt', 't', 'T', 'd', 'w', 'c', 'z', 'x', 'v', 'g']
// 낱자(ㄱ~ㅎ 30자, ㅏ~ㅣ 21자)가 유니코드에 놓인 순서대로
const JAMO = ['r', 'R', 'rt', 's', 'sw', 'sg', 'e', 'E', 'f', 'fr', 'fa', 'fq', 'ft', 'fx', 'fv', 'fg', 'a', 'q', 'Q', 'qt', 't', 'T', 'd', 'w', 'W', 'c', 'z', 'x', 'v', 'g', ...JUNG]
export function toKeys(text: string): string {
  let out = ''
  for (const ch of text) {
    const c = ch.codePointAt(0)!
    if (c >= 0xac00 && c <= 0xd7a3) {
      const n = c - 0xac00
      out += CHO[Math.floor(n / 588)] + JUNG[Math.floor((n % 588) / 28)] + JONG[n % 28]
    } else if (c >= 0x3131 && c <= 0x3163) out += JAMO[c - 0x3131]
    else out += ch
  }
  return out.toUpperCase()
}
/** 코드 입력 칸에 펼쳐 넣는 속성. 한글을 조합하는 동안에는 건드리지 않고(안드로이드 자판이 글자를 겹쳐 넣지 않게), 조합이 끝나면 바꿔요 */
export function codeInput(set: (v: string) => void) {
  return {
    autoComplete: 'off',
    autoCapitalize: 'characters',
    autoCorrect: 'off',
    spellCheck: false,
    onChange: (e: { target: { value: string }; nativeEvent: Event }) => set((e.nativeEvent as InputEvent).isComposing ? e.target.value : toKeys(e.target.value)),
    onCompositionEnd: (e: { currentTarget: { value: string } }) => set(toKeys(e.currentTarget.value)),
  } as const
}

/** 화면이 뜨자마자 입력 칸에 커서를 넣어도 되는 기기인지 (마우스 · 자판을 쓰는 PC 만).
    휴대폰 · 태블릿에서는 넣지 않아요: 손이 닿기 전에 커서만 들어가면 자판은 안 뜨고, 그 칸을 눌러도
    ‘이미 커서가 있는 칸’이라 외부 자판 앱이 올라오지 않는 일이 있어요 (아이폰 · 안드로이드 모두). */
export const FOCUS_FIRST = typeof matchMedia === 'function' && !matchMedia('(pointer: coarse)').matches

/* ── 아이폰 외부 자판(한글 자판 앱)이 막히지 않게 ──
   아이폰은 보안 때문에 비밀번호 칸(type=password)과 전화번호 칸(type=tel)에서는 외부 자판을 막고 기본 자판만 띄워요.
   기본 자판에 한국어가 없는 사람은 그 칸에서 한글을 칠 수 없고, 바뀐 기본 자판이 다음 칸까지 그대로 남기도 해요.
   방 비밀번호 · 방장 비밀번호처럼 이 방에서만 쓰는 비밀번호는 type=text 로 두고 글자만 점으로 가려요 (styles.css 의 .secret).
   점으로 가리기를 못 하는 브라우저는 예전처럼 password 칸이에요. 관리자 비밀번호처럼 계정 비밀번호는 그대로 password 칸이에요. */
const MASK = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('-webkit-text-security', 'disc')
export function secretInput(shown = false) {
  return {
    type: shown || MASK ? 'text' : 'password',
    className: shown || !MASK ? 'input' : 'input secret',
    autoComplete: 'off',
    autoCapitalize: 'none',
    autoCorrect: 'off',
    spellCheck: false,
  } as const
}
/** 방 번호 칸: 숫자판을 띄우되 전화번호 칸(type=tel)은 쓰지 않아요 (아이폰이 외부 자판을 막아요) */
export const roomNumberInput = { type: 'text', inputMode: 'numeric', autoComplete: 'off', maxLength: 6 } as const
/** 진짜 비밀번호 칸(관리자 로그인)에서 들어갈 때: 커서를 먼저 빼서 아이폰이 기본 자판을 다음 화면까지 끌고 가지 않게 */
export const dropFocus = () => (document.activeElement as HTMLElement | null)?.blur?.()

/** 밝기를 바꿔요. 휴대폰 맨 위 줄(상태 표시줄 · 주소창) 색도 바탕색(--paper)과 같게 해요 */
export function setTheme(theme: string) {
  document.documentElement.dataset.theme = theme
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#0d1423' : '#f1f3f8')
}
