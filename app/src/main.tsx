import { Component, lazy, StrictMode, Suspense, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import { MobileVote } from './MobileVote'
import { Loading, Lost, Stamp } from './parts'
import { setTheme } from './ui'
import { Vote } from './Vote'

// 주소 → 화면 (서버는 아는 주소에만 index.html 을 200 으로 줘요)
//   /              픽 (PC)            /m     픽 (휴대폰 · 태블릿)
//   /new           방 만들기 (누구나)    /host  방장 화면      /guide  안내
//   /admin         관리자               /screen/방번호?k=열쇠   큰 화면
// 참여자가 여는 두 화면(/ · /m)은 처음 파일에 함께 담아요: 더 빨리 뜨고, 망이 나쁠 때 놓칠 파일이 없어요
const Admin = lazy(() => import('./Admin').then((m) => ({ default: m.Admin })))
const NewRoom = lazy(() => import('./Host').then((m) => ({ default: m.NewRoom })))
const HostPage = lazy(() => import('./Host').then((m) => ({ default: m.HostPage })))
const Guide = lazy(() => import('./Guide').then((m) => ({ default: m.Guide })))
const Terms = lazy(() => import('./Guide').then((m) => ({ default: m.Terms })))
const Privacy = lazy(() => import('./Guide').then((m) => ({ default: m.Privacy })))
const About = lazy(() => import('./Guide').then((m) => ({ default: m.About })))
const Feedback = lazy(() => import('./Guide').then((m) => ({ default: m.Feedback })))
const Verify = lazy(() => import('./Guide').then((m) => ({ default: m.Verify })))
const Screen = lazy(() => import('./Screen').then((m) => ({ default: m.Screen })))
const Observe = lazy(() => import('./Screen').then((m) => ({ default: m.Observe })))
const Remote = lazy(() => import('./Host').then((m) => ({ default: m.Remote })))

// 화면을 그리기 전에 밝기부터 (깜빡임 없이): 고른 적이 있으면 그것, 없으면 기기 설정
try {
  setTheme(localStorage.getItem('mypick-theme') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'))
  const text = localStorage.getItem('mypick-text') // 참여자가 고른 글자 크기
  if (text === 'l' || text === 'xl') document.documentElement.dataset.text = text
} catch {
  /* 저장을 못 쓰는 브라우저는 밝은 화면으로 */
}

const path = location.pathname.replace(/\/+$/, '') || '/'
const screen = /^\/screen\/(\d{6})$/.exec(path)?.[1]
const observe = /^\/observe\/(\d{6})$/.exec(path)?.[1]

// 휴대폰 · 태블릿(손가락으로 누르는 기기)이나 좁은 화면은 /m 으로 넘겨요. 방 번호(?room=)는 그대로 들고 가요.
// ‘PC 화면으로 보기’를 고른 적이 있으면(?view=pc) 넘기지 않아요. ?view=auto 로 되돌려요.
let forcePc = false
try {
  const v = new URLSearchParams(location.search).get('view')
  if (v) localStorage.setItem('mypick-view', v)
  forcePc = localStorage.getItem('mypick-view') === 'pc'
} catch {
  /* 기억 못 하면 기기에 맞춰요 */
}
// 넘어가는 동안에는 불러오는 틀만 그려요: 떠나는 PC 화면이 요청을 보내다 끊기거나 주소를 고치지 않게
const moving = path === '/' && !forcePc && (matchMedia('(pointer: coarse)').matches || innerWidth < 900)
if (moving) location.replace('/m' + location.search)

function Route() {
  if (path === '/') return moving ? <Loading /> : <Vote />
  if (path === '/m') return <MobileVote />
  if (path === '/new') return <NewRoom />
  if (path === '/host') return <HostPage />
  if (path === '/guide') return <Guide />
  if (path === '/verify') return <Verify />
  if (path === '/about') return <About />
  if (path === '/feedback') return <Feedback />
  if (path === '/terms') return <Terms />
  if (path === '/privacy') return <Privacy />
  if (path === '/admin') return <Admin />
  if (path === '/remote') return <Remote />
  if (screen) return <Screen code={screen} />
  if (observe) return <Observe code={observe} />
  return <Lost title="없는 주소예요">주소를 다시 확인하거나 첫 화면에서 방 번호로 들어와 주세요.</Lost>
}

/** 화면 조각을 못 받았거나(연결이 끊김 · 그 사이 새 버전으로 바뀜) 그리다 멈췄을 때: 흰 화면 대신 다시 불러오기를 보여 줘요 */
class Guard extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false }
  static getDerivedStateFromError = () => ({ broken: true })
  render() {
    if (!this.state.broken) return this.props.children
    return (
      <main className="lost">
        <Stamp className="lost-stamp" />
        <h1>화면을 불러오지 못했어요</h1>
        <p>인터넷 연결을 확인하고 다시 불러와 주세요. 이미 한 픽은 그대로 남아 있어요.</p>
        <button className="btn btn-primary" onClick={() => location.reload()}>
          다시 불러오기
        </button>
      </main>
    )
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Guard>
      <Suspense fallback={<Loading />}>
        <Route />
      </Suspense>
    </Guard>
  </StrictMode>,
)
