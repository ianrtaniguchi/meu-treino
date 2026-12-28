import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { chromium, webkit } from 'playwright'
import sharp from 'sharp'

const devPort = process.env.VISUAL_PORT ?? '4179'
const base = 'http://127.0.0.1:' + devPort
const preview = 'http://127.0.0.1:4180'
const output = resolve(process.env.VISUAL_OUTPUT ?? 'visual-results')
const reference = process.env.VISUAL_REFERENCE
const fixtureTime = new Date('2026-12-11T21:00:00-03:00')
const widths = [[320, 740], [375, 812], [390, 844], [414, 896], [430, 932], [768, 1024], [1440, 900]]
const routes = ['hoje', 'treino', 'dieta', 'corpo', 'assistente', 'onibus', 'config', 'noticias', 'faculdade', 'gastos']
const owner = (await readFile(new URL('../src/assistantConfig.ts', import.meta.url), 'utf8')).match(/OWNER_UID = "([^"]+)"/)[1]
const longText = 'Mensagem longa com endereço https://example.test/' + 'endereco'.repeat(55)
const longReply = [
  'Resposta com **formatação** e [um endereço sem separadores](https://example.test).',
  longText,
  '| Coluna extensa | Outra coluna extensa |',
  '| --- | --- |',
  '| ' + 'valor'.repeat(65) + ' | ' + 'outro'.repeat(65) + ' |',
  '',
  '```text',
  'conteudo'.repeat(100),
  '```',
].join('\n')

function startServer(args, port) {
  return spawn(process.execPath, ['node_modules/vite/bin/vite.js', ...args, '--host', '127.0.0.1', '--port', port, '--strictPort'], { stdio: 'inherit' })
}

async function waitForServer(url) {
  for (let attempt = 0; ; attempt++) {
    try {
      await fetch(url)
      return
    } catch (error) {
      if (attempt === 40) throw error
      await new Promise(resolve => setTimeout(resolve, 250))
    }
  }
}

function replaceFixture(source, expression, replacement) {
  assert.match(source, expression, 'A fronteira da fixture mudou')
  return source.replace(expression, replacement)
}

async function setup(browser, { width, height, standalone = false, identity = 'owner' }) {
  const context = await browser.newContext({
    viewport: { width, height },
    isMobile: width < 600,
    hasTouch: width < 600,
    reducedMotion: 'reduce',
    locale: 'pt-BR',
    timezoneId: 'America/Bahia',
    serviceWorkers: 'block',
  })
  await context.addInitScript(({ standalone, splashTime }) => {
    localStorage.setItem('meu_treino_last_splash_at', String(splashTime))
    if (standalone) Object.defineProperty(navigator, 'standalone', { value: true })
    const viewport = new EventTarget()
    Object.assign(viewport, { height: innerHeight, offsetTop: 0, scale: 1 })
    const nativeViewport = window.visualViewport
    Object.defineProperty(window, 'visualViewport', {
      value: viewport,
    })
    function syncViewport() {
      if (!window.testKeyboard) Object.assign(viewport, {
        height: nativeViewport.height, offsetTop: nativeViewport.offsetTop, scale: nativeViewport.scale,
      })
      viewport.dispatchEvent(new Event('resize'))
    }
    nativeViewport.addEventListener('resize', syncViewport)
    nativeViewport.addEventListener('scroll', syncViewport)
    syncViewport()
    window.setTestKeyboard = (height, top = 0) => {
      window.testKeyboard = height !== null
      Object.assign(viewport, { height: height ?? innerHeight, offsetTop: top })
      viewport.dispatchEvent(new Event('resize'))
    }
  }, { standalone, splashTime: fixtureTime.getTime() })
  let backend = 'ready'
  let releaseLocal
  let releaseChat
  const wake = new Promise(resolve => { releaseLocal = resolve })
  const response = new Promise(resolve => { releaseChat = resolve })
  const page = await context.newPage()
  page.setDefaultTimeout(10_000)
  await page.clock.setFixedTime(fixtureTime)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin === base) {
      const sync = url.pathname === '/src/data/sync.ts'
      const assistant = url.pathname === '/src/lib/assistant.ts'
      if ((!sync && !assistant) || identity === 'guest') return route.continue()
      const original = await route.fetch()
      let source = await original.text()
      if (sync) {
        const user = { uid: identity === 'owner' ? owner : 'visual-visitor', email: 'visual@example.test', displayName: 'Pessoa Teste' }
        source = replaceFixture(source, /let currentStatus = \{\s*authReady: false,\s*user: null,/, `let currentStatus = { authReady: true, user: ${JSON.stringify(user)},`)
        source = replaceFixture(source, /function initSyncManager\(\) \{/, 'function initSyncManager() { return;')
      } else {
        source = replaceFixture(source, /async function defaultGetIdToken\(\) \{/, 'async function defaultGetIdToken() { return "visual-fixture";')
      }
      return route.fulfill({ response: original, body: source })
    }
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS' }
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    if (identity !== 'guest' && url.pathname.endsWith('/chat/local-ready')) {
      return route.fulfill({ headers, json: { ready: true, models: [{ key: 'visual-model', name: 'Modelo de teste', loaded: false }] } })
    }
    if (identity !== 'guest' && url.pathname.endsWith('/chat/local-load')) {
      if (backend === 'waiting') await wake
      return route.fulfill({ headers, body: '{"progress":0.5}\n{"loaded":true}\n' })
    }
    if (identity !== 'guest' && url.pathname.endsWith('/chat')) {
      if (backend === 'unavailable') return route.fulfill({ headers, status: 503, json: { error: 'Servidor indisponível' } })
      if (backend === 'rate-limited') return route.fulfill({
        headers: { ...headers, 'access-control-expose-headers': 'Retry-After', 'Retry-After': '3' },
        status: 429,
        json: { code: 'groq_rate_limit', error: 'error: limite (TPM) da Groq atingido.' },
      })
      if (backend === 'waiting') await response
      return route.fulfill({ headers, json: { choices: [{ message: { content: longReply } }] } })
    }
    return route.abort()
  })

  async function open(tab) {
    await page.goto(`${base}/?tab=${tab}`)
    const start = page.getByRole('button', { name: 'começar' })
    await start.or(page.locator('.tabbar')).first().waitFor()
    if (await start.isVisible()) await start.click()
    if (standalone) {
      await page.addStyleTag({ content: ':root { --sat: 47px; --sab: 34px; --sal: 0px; --sar: 0px; }' })
    }
    await page.locator('.tabbar').waitFor()
    await page.locator('.splash-overlay').waitFor({ state: 'hidden' })
    await page.evaluate(() => document.fonts.ready)
    assert.deepEqual(errors, [], `${tab}: exceções no navegador`)
  }

  return { page, context, open, setBackend: value => { backend = value }, releaseLocal, releaseChat }
}

async function capture(page, name) {
  const file = join(output, name + '.png')
  await page.screenshot({ path: file, animations: 'disabled', caret: 'hide' })
  if (!reference) return
  const pixels = image => sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const [actual, expected] = await Promise.all([pixels(file), pixels(join(reference, name + '.png'))])
  assert.deepEqual(actual.info, expected.info, name)
  let different = 0
  for (let i = 0; i < actual.data.length; i += 4) {
    if ([0, 1, 2].some(channel => Math.abs(actual.data[i + channel] - expected.data[i + channel]) > 20)) different++
  }
  assert.ok(different / (actual.info.width * actual.info.height) <= 0.015, `${name}: mais de 1,5% dos pixels mudaram`)
}

async function verifyAssistantSettings(page, exerciseSelection = false) {
  const model = page.getByRole('combobox', { name: 'Modelo em nuvem' })
  await model.waitFor()
  assert.equal(await model.inputValue(), 'auto')
  if (exerciseSelection) {
    await model.selectOption('qwen/qwen3.8-27b')
    assert.equal(await model.inputValue(), 'qwen/qwen3.8-27b')
    await model.selectOption('auto')
    const diagnostics = page.getByText('Diagnóstico do assistente', { exact: true })
    await diagnostics.click()
    await page.getByRole('button', { name: 'Verificar disponibilidade' }).waitFor()
    await diagnostics.click()
  }
}

async function verifyGeometry(page, label, keyboard = false) {
  const failures = await page.evaluate(keyboard => {
    const failures = []
    const main = document.querySelector('main.scroll')
    const nav = document.querySelector('.tabbar')
    const header = main.querySelector('.prompt-header-bar')
    const log = main.querySelector('.assistant-messages')
    const composer = main.querySelector('.assistant-composer-wrap')
    const rect = element => element.getBoundingClientRect()
    const compare = (upper, lower, label) => {
      if (upper && lower && rect(upper).bottom > rect(lower).top + 1) failures.push(label)
    }
    const inside = (element, box, label) => {
      const bounds = rect(element)
      if (bounds.left < box.left - 1 || bounds.right > box.right + 1 ||
          bounds.top < box.top - 1 || bounds.bottom > box.bottom + 1) failures.push(label)
    }
    const viewport = window.visualViewport
    const box = { left: 0, right: innerWidth, top: keyboard ? viewport.offsetTop : 0, bottom: keyboard ? viewport.offsetTop + viewport.height : innerHeight }
    inside(main, box, 'área principal fora do viewport')
    if (!keyboard) {
      inside(nav, box, 'navegação fora do viewport')
      compare(main, nav, 'conteúdo sobre a navegação')
      for (const button of nav.querySelectorAll('button')) {
        inside(button, rect(nav), 'botão fora da navegação')
        if (rect(button).height < 44 || rect(button).width < 44) failures.push('alvo da navegação menor que 44 px')
        const label = button.querySelector('.tabbar-label')
        const visibleLabel = label && Number(getComputedStyle(label).opacity) > 0
        const expectsLabel = button.hasAttribute('aria-current') && !button.classList.contains('ai-center')
        if (Boolean(visibleLabel) !== expectsLabel) failures.push('visibilidade do rótulo da aba incorreta')
        if (visibleLabel) {
          const text = document.createRange()
          text.selectNodeContents(label)
          const textBounds = text.getBoundingClientRect()
          if (textBounds.left < rect(button).left - 1 || textBounds.right > rect(button).right + 1 ||
              textBounds.bottom > rect(nav).bottom + 1) failures.push('texto cortado na navegação')
        }
      }
    } else if (getComputedStyle(nav).display !== 'none') failures.push('navegação sobre o teclado')
    if (document.documentElement.scrollWidth > innerWidth + 1 || main.scrollWidth > main.clientWidth + 1) failures.push('overflow horizontal da página')
    if (log) {
      inside(header, rect(main), 'cabeçalho fora da área principal')
      compare(header, log, 'cabeçalho sobre a conversa')
      compare(log, composer, 'conversa sob o compositor')
      inside(composer, rect(main), 'compositor fora da área principal')
      if (rect(log).height < 32) failures.push('conversa sem altura útil')
      if (log.scrollWidth > log.clientWidth + 1) failures.push('overflow horizontal da conversa')
      for (const bubble of log.querySelectorAll('.assistant-bubble')) {
        if (rect(bubble).right > rect(log).right + 1 || rect(bubble).left < rect(log).left - 1 ||
            bubble.scrollWidth > bubble.clientWidth + 1) failures.push('conteúdo fora do balão')
      }
    }
    return [...new Set(failures)]
  }, keyboard)
  assert.deepEqual(failures, [], label)
}

async function conversation(browser, engine) {
  const test = await setup(browser, { width: 390, height: 844, standalone: true })
  const { page } = test
  const replies = page.locator('.assistant-bubble.assistant:not(.assistant-typing-bubble):not(.assistant-bubble-error)')
  try {
    await test.open('assistente')
    const input = page.getByRole('textbox', { name: 'Mensagem para o assistente' })
    const send = page.getByRole('button', { name: 'Enviar mensagem' })
    const log = page.getByRole('log')
    assert.equal(await page.evaluate(() => navigator.standalone), true)
    await verifyGeometry(page, engine + ' standalone com insets')
    await capture(page, engine + '-standalone')
    for (const [label, title] of [['Selecionar persona do assistente', 'Escolha o agente'], ['Adicionar anexo', 'Adicionar anexo']]) {
      const opener = page.getByRole('button', { name: label })
      await opener.focus()
      await opener.press('Enter')
      const dialog = page.getByRole('dialog', { name: title })
      await dialog.waitFor()
      await capture(page, engine + '-dialogo-' + label.split(' ')[0].toLowerCase())
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(await opener.evaluate(el => document.activeElement === el), true)
    }
    await page.getByRole('button', { name: 'Unrestricted' }).click()
    await page.getByRole('combobox', { name: 'Modelo local' }).waitFor()
    test.setBackend('waiting')
    await input.fill('Olá')
    await send.click()
    await page.getByText('Preparando modelo local…').waitFor()
    await input.fill('Rascunho durante a espera')
    assert.equal(await send.isDisabled(), true)
    await page.getByRole('button', { name: 'Alterar tema' }).click()
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light')
    await verifyGeometry(page, engine + ' carregando modelo local')
    await capture(page, engine + '-modelo-local')
    test.releaseLocal()
    await page.getByText('Pensando...', { exact: true }).waitFor()
    await capture(page, engine + '-llm')
    test.releaseChat()
    await log.getByText('Resposta com', { exact: false }).first().waitFor()
    assert.equal(await input.inputValue(), 'Rascunho durante a espera')
    test.setBackend('ready')
    for (let index = 0; index < 6; index++) {
      await input.fill(index === 0 ? longText : `Mensagem curta ${index}`)
      await send.click()
      try {
        await replies.nth(index + 1).waitFor({ state: 'attached' })
      } catch (error) {
        throw new Error(`${engine}: falha na resposta ${index + 2}. ${(await log.innerText()).slice(-400)}`, { cause: error })
      }
    }
    assert.equal(await log.evaluate(el => el.scrollHeight > el.clientHeight * 3), true)
    await verifyGeometry(page, engine + ' conversa longa')
    await capture(page, engine + '-conversa')
    await page.waitForFunction(() => {
      const log = document.querySelector('[role="log"]')
      return log.scrollHeight - log.clientHeight - log.scrollTop < 2
    })
    const header = page.locator('.prompt-header-bar')
    await header.and(page.locator('[data-title-size="compact"]')).waitFor()
    const compactHeader = await header.boundingBox()
    await log.evaluate(el => { el.scrollTop = 0 })
    await header.and(page.locator('[data-title-size="large"]')).waitFor()
    const largeHeader = await header.boundingBox()
    assert.equal(largeHeader.y, compactHeader.y, 'cabeçalho deve permanecer no topo')
    assert.ok(largeHeader.height > compactHeader.height, 'cabeçalho deve encolher durante a rolagem')
    await page.getByRole('button', { name: 'Rolar para a última mensagem' }).click()
    test.setBackend('unavailable')
    await input.fill('Teste de indisponibilidade')
    await send.click()
    await log.getByRole('alert').waitFor()
    await verifyGeometry(page, engine + ' backend indisponível')
    await capture(page, engine + '-backend')
    test.setBackend('ready')
    await log.getByRole('button', { name: /tentar novamente/i }).click()
    await log.getByRole('alert').waitFor({ state: 'hidden' })
    await replies.nth(7).waitFor({ state: 'attached' })
    await page.getByRole('button', { name: /unrestricted.*ativo/i }).click()
    test.setBackend('rate-limited')
    await input.fill('Fala que me ama')
    await send.click()
    await log.getByText(/limite \(TPM\) da Groq atingido/i).waitFor()
    const retry = log.getByRole('button', { name: /tentar novamente/i })
    assert.equal(await retry.isDisabled(), true)
    await input.fill('Rascunho durante o limite')
    assert.equal(await send.isDisabled(), true)
    await verifyGeometry(page, engine + ' limite da Groq')
    test.setBackend('ready')
    await retry.click()
    await log.getByRole('alert').waitFor({ state: 'hidden' })
    assert.equal(await input.inputValue(), 'Rascunho durante o limite')
    await input.focus()
    await page.evaluate(() => window.setTestKeyboard(420, 16))
    await page.waitForFunction(() => document.documentElement.dataset.keyboard === 'open')
    await input.fill('Linha de rascunho\n'.repeat(16))
    await verifyGeometry(page, engine + ' teclado em retrato', true)
    await capture(page, engine + '-teclado')
    await page.evaluate(() => window.setTestKeyboard(null))
    await page.waitForFunction(() => !document.documentElement.dataset.keyboard)
    await input.fill('')
    await page.setViewportSize({ width: 844, height: 390 })
    await page.addStyleTag({ content: ':root { --sat: 0px; --sab: 21px; --sal: 47px; --sar: 47px; }' })
    await verifyGeometry(page, engine + ' orientação horizontal')
    await capture(page, engine + '-paisagem')
    await input.focus()
    await page.evaluate(() => window.setTestKeyboard(220))
    await page.waitForFunction(() => document.documentElement.dataset.keyboard === 'open')
    await verifyGeometry(page, engine + ' teclado em paisagem', true)
    await capture(page, engine + '-paisagem-teclado')
    await page.evaluate(() => window.setTestKeyboard(null))
    await test.open('corpo')
    const field = page.getByRole('textbox', { name: /peso \(kg\)/i })
    await field.focus()
    await page.evaluate(() => window.setTestKeyboard(220))
    await page.waitForFunction(() => document.documentElement.dataset.keyboard === 'open')
    await verifyGeometry(page, engine + ' teclado em formulário', true)
  } finally {
    await test.context.close()
  }
}

async function themeRoutes(browser, engine) {
  const test = await setup(browser, { width: 390, height: 844 })
  try {
    for (const label of ['Editorial', 'Quartzo']) {
      await test.open('config')
      await test.page.getByRole('radio', { name: new RegExp(label) }).tap()
      const settings = test.page.getByRole('navigation')
      await settings.getByRole('button', { name: 'Assistente' }).tap()
      assert.equal(await test.page.locator('main').getAttribute('data-tab'), 'assistente')
      for (const tab of routes) {
        await test.open(tab)
        if (tab === 'assistente') {
          await test.page.getByRole('button', { name: 'Unrestricted' }).click()
          await test.page.getByRole('combobox', { name: 'Modelo local' }).waitFor()
        }
        if (tab === 'config') await verifyAssistantSettings(test.page)
        await verifyGeometry(test.page, `${engine} ${label} ${tab}`)
        await capture(test.page, `${engine}-390-${tab}-${label.toLowerCase()}`)
      }
    }
  } finally {
    await test.context.close()
  }
}

async function homeNavigation(browser, engine) {
  const { page, context, open } = await setup(browser, { width: 390, height: 844, standalone: true })
  try {
    await open('hoje')
    const bottomGap = await page.locator('.tabbar').evaluate(nav => innerHeight - nav.getBoundingClientRect().bottom)
    assert.ok(Math.abs(bottomGap - 34) < 1, 'a cápsula deve respeitar o inset inferior simulado')
    for (const height of [932, 740, 844]) {
      await page.setViewportSize({ width: 390, height })
      await page.waitForFunction(() => Math.abs(document.querySelector('.app').getBoundingClientRect().bottom - innerHeight) < 1)
      const gap = await page.locator('.tabbar').evaluate(nav => innerHeight - nav.getBoundingClientRect().bottom)
      assert.ok(Math.abs(gap - 34) < 1, 'redimensionar não deve reservar espaço de barra do navegador')
    }
    // Emulate a stale shell measurement surviving an iOS background/resume.
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--app-viewport-height', '760px')
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    })
    await page.waitForFunction(() => Math.abs(document.querySelector('.app').getBoundingClientRect().bottom - innerHeight) < 1)
    const main = page.locator('main')
    const faculty = page.locator('details.today-module').filter({ hasText: 'Faculdade' })
    await faculty.locator('summary').click()
    await faculty.getByRole('button', { name: 'Abrir Faculdade' }).waitFor()
    await main.evaluate(element => { element.scrollTop = element.scrollHeight })
    await page.locator('.prompt-header-bar[data-title-size="compact"]').waitFor()
    await verifyGeometry(page, engine + ' Hoje com card expandido e título compacto')
    await faculty.getByRole('button', { name: 'Abrir Faculdade' }).click()
    await page.getByRole('heading', { name: 'Faculdade', exact: true }).waitFor()

    await open('config')
    await page.getByRole('combobox', { name: 'Tela inicial neste dispositivo' }).selectOption('assistente')
    await page.goto(base + '/')
    await page.getByRole('heading', { name: 'Assistente', exact: true }).waitFor()
    await open('hoje')
    await page.getByRole('heading', { name: 'Hoje', exact: true }).waitFor()
  } finally {
    await context.close()
  }
}

async function lockedExpenses(browser, engine) {
  const test = await setup(browser, { width: 390, height: 844 })
  const { page } = test
  const pin = '649183'
  try {
    await test.open('hoje')
    await page.evaluate(async pin => {
      const { saveLockSetup } = await import('/src/lib/lock.ts')
      await saveLockSetup('visual-fixture', pin)
    }, pin)
    await page.goto(base + '/?tab=gastos')
    await page.getByRole('heading', { name: 'Sessão bloqueada' }).waitFor()
    await capture(page, engine + '-bloqueio-global')
    async function unlock(scope) {
      await scope.getByRole('button', { name: 'Usar PIN de reserva' }).click()
      await scope.getByLabel('PIN de reserva (4–6 dígitos)').fill(pin)
      await scope.getByRole('button', { name: 'Confirmar PIN' }).click()
    }
    await unlock(page.getByRole('dialog', { name: 'Sessão bloqueada' }))
    const expensesLock = page.getByRole('region', { name: 'Gastos bloqueado' })
    await expensesLock.waitFor()
    await capture(page, engine + '-bloqueio-gastos')
    await unlock(expensesLock)
    await expensesLock.waitFor({ state: 'hidden' })
    await verifyGeometry(page, engine + ' Gastos desbloqueado')
    await capture(page, engine + '-gastos-desbloqueado')
  } finally {
    await test.context.close()
  }
}

async function offlineReload() {
  const server = startServer(['preview'], '4180')
  try {
    await waitForServer(preview)
    const browser = await chromium.launch()
    try {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
      await context.addInitScript(() => localStorage.setItem('meu_treino_last_splash_at', String(Date.now())))
      await context.route('**/*', route => new URL(route.request().url()).origin === preview ? route.continue() : route.abort())
      const page = await context.newPage()
      page.setDefaultTimeout(10_000)
      const manifest = await (await page.request.get(preview + '/manifest.webmanifest')).json()
      assert.equal(manifest.display, 'standalone')
      assert.notEqual(manifest.orientation, 'portrait')
      await page.goto(preview + '/?tab=assistente')
      await page.getByRole('button', { name: 'começar' }).click()
      await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller))
      await context.setOffline(true)
      await page.reload()
      await page.getByRole('heading', { name: 'Assistente' }).waitFor()
      await page.evaluate(() => document.fonts.ready)
      assert.equal(await page.evaluate(() => navigator.onLine), false)
      await verifyGeometry(page, 'build offline')
      await capture(page, 'chromium-build-offline')
    } finally {
      await browser.close()
    }
  } finally {
    server.kill()
  }
}

const server = startServer([], devPort)
try {
  await waitForServer(base)
  await mkdir(output, { recursive: true })
  for (const [engine, browserType] of Object.entries({ chromium, webkit })) {
    if (process.env.VISUAL_BROWSER && process.env.VISUAL_BROWSER !== engine) continue
    const browser = await browserType.launch()
    try {
      await homeNavigation(browser, engine)
      await conversation(browser, engine)
      for (const [width, height] of widths) {
        const test = await setup(browser, { width, height })
        try {
          for (const tab of routes) {
            await test.open(tab)
            assert.equal(await test.page.locator('main.scroll').getAttribute('data-tab'), tab)
            if (tab === 'assistente') {
              await test.page.getByRole('button', { name: 'Unrestricted' }).click()
              await test.page.getByRole('combobox', { name: 'Modelo local' }).waitFor()
            }
            if (tab === 'config') await verifyAssistantSettings(test.page, width === 390)
            await verifyGeometry(test.page, `${engine} ${width} ${tab}`)
            await capture(test.page, `${engine}-${width}-${tab}`)
          }
        } finally {
          await test.context.close()
        }
        console.log(`${engine} ${width}px: ${routes.length} rotas`)
      }
      await themeRoutes(browser, engine)
      await lockedExpenses(browser, engine)
      for (const identity of ['guest', 'visitor']) {
        const test = await setup(browser, { width: 390, height: 844, identity })
        try {
          await test.open('assistente')
          await verifyGeometry(test.page, `${engine} ${identity}`)
          await capture(test.page, `${engine}-390-assistente-${identity}`)
          if (identity === 'guest') {
            await test.page.getByRole('navigation').getByRole('button', { name: 'Hoje' }).click()
            await verifyGeometry(test.page, `${engine} guest Hoje`)
            await capture(test.page, `${engine}-390-hoje-guest`)
          }
        } finally {
          await test.context.close()
        }
      }
    } finally {
      await browser.close()
    }
  }
  if (process.env.VISUAL_BROWSER !== 'webkit') await offlineReload()
} finally {
  server.kill()
}
