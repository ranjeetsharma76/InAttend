// Run only on a disposable restored P8 demo. See docs/P19.md.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {parseEnv} from 'node:util'
import {createRequire} from 'node:module'
import {start} from './exercise-companies.mjs'

const {chromium}=createRequire(new URL('../../.data/p19/package.json',import.meta.url))('playwright-core')
const target=process.argv[2]
assert.match(target||'',/^InAttend_Restore_[a-f0-9]{32}$/)
const env=parseEnv(readFileSync('.env.mssql','utf8'))
assert.ok(!env.INATTEND_COMPANY_DB_URLS && env.INATTEND_SINGLE_SQL_COMPANIES)
assert.equal(env.DATABASE_URL.match(/(?:Database|Initial Catalog)=/gi)?.length,1)
assert.ok(env.DATABASE_URL.includes('Database=InAttend;'))
env.DATABASE_URL=env.DATABASE_URL.replace('Database=InAttend;','Database='+target+';')
const accounts=JSON.parse(readFileSync('.data/p8-accounts.json','utf8'))
const {origin,stop}=await start(env)
let browser
const failures=[]
async function check(user){
  const page=await browser.newPage({viewport:{width:1500,height:950},reducedMotion:'reduce'})
  page.setDefaultTimeout(12000)
  let current='login', pages=0,tabs=0
  const fail=reason=>failures.push([user,current,reason])
  page.on('pageerror',err=>fail(err.name))
  page.on('response',r=>{
    const path=new URL(r.url()).pathname
    if(r.status()>=400 && !(current==='login'&&path==='/api/session/bootstrap'&&r.status()===401))
      fail(r.status()+' '+path)
  })
  await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
  await page.goto(origin)
  await page.locator('[autocomplete=username]').fill(user)
  const password=page.locator('[autocomplete=current-password]')
  await password.fill(user==='localadmin'?readFileSync('.data/localadmin.txt','utf8').trim():accounts[user].password)
  await password.press('Enter')
  await page.locator('.sidebar nav a').first().waitFor()
  await page.getByText(/InAttend Demo ·/).first().waitFor()
  const workspaceNames=await page.locator('.side-ws button').allTextContents()
  const content=page.locator('.content')
  async function verify(){
    await page.waitForFunction(()=>{
      const el=document.querySelector('.content')
      return el?.innerText.trim().length>=60&&!el.querySelector('.skeleton,[aria-label="Loading"]')
    })
    const text=await content.innerText()
    if(text.trim().length<60||/this view could not be displayed|something went wrong|unable to load|failed to load|internal server error/i.test(text))fail('Rendering failed')
  }
  for(const name of workspaceNames){
    if(workspaceNames.length>1){
      await page.locator('.ws-chip').click()
      await page.getByRole('menuitemradio').filter({hasText:name.trim()}).first().click()
    }
    const links=await page.locator('.sidebar nav a').evaluateAll(as=>as.map(a=>a.hash))
    assert.ok(links.length)
    for(const hash of links){
      current=hash
      await page.locator('.sidebar nav a[href="'+hash+'"]').click()
      await page.waitForTimeout(550)
      await verify()
      if(!page.url().endsWith(hash))fail('Unexpected route')
      pages++
      if(hash==='#/my/attendance'){
        const shortcut=page.getByRole('button',{name:'Request WFH / On-Duty',exact:true}).first()
        await shortcut.click()
        await page.getByText('Submit WFH request',{exact:true}).waitFor()
        await page.keyboard.press('Escape')
      }
      if(hash==='#/my/payslips'){
        for(const [name,magic] of [[/Download .* PDF$/,'25504446'],[/Download FY.*ZIP/,'504b0304']]){
          const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name}).first().click()])
          assert.equal(readFileSync(await download.path()).subarray(0,4).toString('hex'),magic)
        }
      }
      const group=content.locator('[role=tablist]:visible').first()
      if(await group.count()){
        const choices=group.locator('[role=tab]:visible')
        const count=await choices.count()
        for(let i=0;i<count;i++){
          const tab=choices.nth(i)
          if(!await tab.count()||await tab.isDisabled())continue
          current=hash+' tab '+i
          await tab.click()
          await page.waitForTimeout(400)
          await verify()
          tabs++
        }
      }
      console.log(user,hash,pages,tabs)
    }
  }
  assert.ok(pages>=({localadmin:35,demoasha:10,demomira:18})[user])
  await page.close()
}
try{
  browser=await chromium.launch({channel:'chrome'})
  const results=await Promise.allSettled(['demoasha','demomira','localadmin'].map(check))
  for(const result of results)if(result.status==='rejected')failures.push(result.reason.message.slice(0,300))
  assert.deepEqual(failures,[])
}finally{
  try{await browser?.close()}finally{await stop()}
}
