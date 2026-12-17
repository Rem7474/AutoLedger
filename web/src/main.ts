import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './router'
import { i18n } from './i18n'
import { vDialog } from './directives/dialog'
import { vClickable } from './directives/clickable'
import { initPwaUpdates, installPreloadErrorRecovery } from './composables/usePwaUpdate'
import './assets/main.css'

const app = createApp(App)
app.use(createPinia())
app.use(router)
app.use(i18n)
app.directive('dialog', vDialog)
app.directive('clickable', vClickable)
app.mount('#app')

if (import.meta.env.PROD) {
  installPreloadErrorRecovery()
  window.addEventListener('load', () => {
    void initPwaUpdates()
  })
}
