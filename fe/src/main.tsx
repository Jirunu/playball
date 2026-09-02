import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'

import App from '@/app/App'
import { AuthProvider } from '@/features/auth'
import '@/index.css'

const rootElement = document.getElementById('root')
if (!rootElement) throw new Error('#root element not found')

createRoot(rootElement).render(
  <StrictMode>
    <BrowserRouter>
      {/* BrowserRouter 안쪽에 둔다. 가드(S15P21A503-128)가 라우터 훅을 쓰게 되면
          바깥에 있던 Provider 를 그때 다시 옮겨야 한다. */}
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
)
