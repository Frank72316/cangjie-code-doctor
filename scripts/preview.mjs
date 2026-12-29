// Loopback-only UI. Separate trusted manual local checks and Linux container verification.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import { NativeBridge, EXAMPLE_IDS, runNative } from './native-bridge.mjs';
import { canCapture, captureLimit, captureSource, captureTogether } from './local-source.mjs';
import {readStarter,starterName,readBatchProject,batchName} from './cjdiag-release.mjs';
import { openCjdiag } from './cjdiag-service.mjs';
import { localEnvironment } from './local-process.mjs';
import { createStudentWorkspace } from './student-trial.mjs';
import { PAGE_ROUTES } from '../web/navigation.mjs';
import { RevisionStore } from './revision-store.mjs';
import { MAX_REVISION_BYTES } from '../web/revision.mjs';
import { VerificationService } from './verification-service.mjs';
import { localDiagnosticRecord } from '../web/local-check.mjs';
import { LocalCheckService } from './local-check-service.mjs';
import { AIService, loadAIConfig } from './ai-service.mjs';
import { recoverRetrieval } from './retrieval-evidence-store.mjs';
import { StorageService } from './storage-service.mjs';
import { applyVoxelTheme, voxelRoutes } from './voxel-theme.mjs';
import { applyCompanion, companionRoutes } from './companion-theme.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const pageRoutes = new Map([['/', PAGE_ROUTES[0]], ...PAGE_ROUTES.map(page => [page.path, page])]);
const routes = new Map([
  ...companionRoutes,
  ...[...pageRoutes.keys()].map(path => [path, ['web/index.html', 'text/html; charset=utf-8']]),
  ['/styles.css', ['web/styles.css', 'text/css; charset=utf-8']],
  ['/assets/doctor-icons.svg', ['web/assets/doctor-icons.svg', 'image/svg+xml']],
  ...['hero-desk', 'underline', 'arrow', 'frame', 'paper'].map(name =>
    [`/assets/sketch/${name}.svg`, [`web/assets/sketch/${name}.svg`, 'image/svg+xml']]),
  ...['book', 'pencil', 'lightbulb'].map(name =>
    [`/assets/doodles/${name}.svg`, [`web/assets/doodles/${name}.svg`, 'image/svg+xml']]),
  ['/assets/jetbrains-mono-regular.woff2', ['web/assets/jetbrains-mono-regular.woff2', 'font/woff2']],
  ['/assets/credits.html', ['web/assets/credits.html', 'text/html; charset=utf-8']],
  ...['phosphor-MIT.txt', 'jetbrains-mono-OFL.txt', 'rough-MIT.txt', 'mega-doodles-CC-BY-SA-4.0.txt'].map(name =>
    [`/assets/licenses/${name}`, [`web/assets/licenses/${name}`, 'text/plain; charset=utf-8']]),
  ['/app.mjs', ['web/app.mjs', 'text/javascript; charset=utf-8']],
  ['/library.mjs', ['web/library.mjs','text/javascript; charset=utf-8']],
  ['/library-programs.mjs', ['web/library-programs.mjs','text/javascript; charset=utf-8']],
  ['/library.css', ['web/library.css','text/css; charset=utf-8']],
  ['/research.mjs', ['web/research.mjs','text/javascript; charset=utf-8']],
  ['/research.css', ['web/research.css','text/css; charset=utf-8']],
  ['/signature-reference.mjs', ['web/signature-reference.mjs', 'text/javascript; charset=utf-8']],
  ['/source-capture.mjs', ['web/source-capture.mjs', 'text/javascript; charset=utf-8']],
  ['/source-entry.mjs', ['web/source-entry.mjs', 'text/javascript; charset=utf-8']],
  ['/source-batch.mjs', ['web/source-batch.mjs', 'text/javascript; charset=utf-8']],
  ['/batch-guidance.mjs', ['web/batch-guidance.mjs', 'text/javascript; charset=utf-8']],
  ['/batch-report.mjs', ['web/batch-report.mjs', 'text/javascript; charset=utf-8']],
  ['/batch-copies.mjs', ['web/batch-copies.mjs', 'text/javascript; charset=utf-8']],
  ['/together.mjs', ['web/together.mjs', 'text/javascript; charset=utf-8']],
  ['/together-panel.mjs', ['web/together-panel.mjs', 'text/javascript; charset=utf-8']],
  ['/batch-panel.mjs', ['web/batch-panel.mjs', 'text/javascript; charset=utf-8']],
  ['/source-entry.css', ['web/source-entry.css', 'text/css; charset=utf-8']],
  ['/cjdiag-argument.mjs', ['web/cjdiag-argument.mjs', 'text/javascript; charset=utf-8']],
  ['/cjdiag-choices.mjs', ['web/cjdiag-choices.mjs', 'text/javascript; charset=utf-8']],
  ['/cjdiag-review.mjs', ['web/cjdiag-review.mjs', 'text/javascript; charset=utf-8']],
  ['/cjdiag-review-ui.mjs', ['web/cjdiag-review-ui.mjs', 'text/javascript; charset=utf-8']],
  ['/cjdiag-edits.mjs', ['web/cjdiag-edits.mjs', 'text/javascript; charset=utf-8']],
  ['/cjdiag.mjs', ['web/cjdiag.mjs', 'text/javascript; charset=utf-8']],
  ['/cjdiag.css', ['web/cjdiag.css', 'text/css; charset=utf-8']],
  ['/signature-hints.mjs', ['web/signature-hints.mjs', 'text/javascript; charset=utf-8']],
  ['/signature-hints.css', ['web/signature-hints.css', 'text/css; charset=utf-8']],
  ['/navigation.mjs', ['web/navigation.mjs', 'text/javascript; charset=utf-8']],
  ['/ai-settings.mjs', ['web/ai-settings.mjs', 'text/javascript; charset=utf-8']],
  ['/report.mjs', ['web/report.mjs', 'text/javascript; charset=utf-8']],
  ['/revision.mjs', ['web/revision.mjs', 'text/javascript; charset=utf-8']],
  ['/document-evidence.mjs', ['web/document-evidence.mjs', 'text/javascript; charset=utf-8']],
  ['/document-guide.mjs', ['web/document-guide.mjs', 'text/javascript; charset=utf-8']],
  ['/scope-guidance.mjs', ['web/scope-guidance.mjs', 'text/javascript; charset=utf-8']],
  ['/revision-report.mjs', ['web/revision-report.mjs', 'text/javascript; charset=utf-8']],
  ['/verification.mjs', ['web/verification.mjs', 'text/javascript; charset=utf-8']],
  ['/verification-ui.mjs', ['web/verification-ui.mjs', 'text/javascript; charset=utf-8']],
  ['/check-report.mjs', ['web/check-report.mjs', 'text/javascript; charset=utf-8']],
  ['/check-trail.mjs', ['web/check-trail.mjs', 'text/javascript; charset=utf-8']],
  ['/local-check.mjs', ['web/local-check.mjs', 'text/javascript; charset=utf-8']],
  ['/local-check-ui.mjs', ['web/local-check-ui.mjs', 'text/javascript; charset=utf-8']],
  ['/storage-ui.mjs', ['web/storage-ui.mjs', 'text/javascript; charset=utf-8']],
  ['/evidence-review.mjs', ['web/evidence-review.mjs', 'text/javascript; charset=utf-8']],
  ['/evidence-review-ui.mjs', ['web/evidence-review-ui.mjs', 'text/javascript; charset=utf-8']],
  ['/output-difference.mjs', ['web/output-difference.mjs', 'text/javascript; charset=utf-8']],
  ['/process-evidence.mjs', ['web/process-evidence.mjs', 'text/javascript; charset=utf-8']],
  ['/evidence-bundle.mjs', ['web/evidence-bundle.mjs', 'text/javascript; charset=utf-8']],
  ['/task.mjs', ['web/task.mjs', 'text/javascript; charset=utf-8']],
  ...['type_mismatch', 'undefined_name', 'argument_count', 'hello', 'api_slice', 'scope_example', 'call_example'].map(name =>
    [`/fixtures/${name}.json`, [`tests/fixtures/${name}.json`, 'application/json; charset=utf-8']])
]);
export function makeServer({bridge = null, cjdiagService = null, revisionStore = bridge?.root ? new RevisionStore(bridge.root) : null, verificationService = null, localCheckService = null, aiService = null, previewTheme = null, workbenchTheme = null, studentTrial = false, offlineDemo = false,
  storageService = bridge?.root ? new StorageService({root:bridge.root,revisionStore,verificationService}) : null} = {}) {
  if (previewTheme !== null && previewTheme !== 'voxel') throw new Error('Unknown preview theme');
  if (workbenchTheme !== null && workbenchTheme !== 'voxel') throw new Error('Unknown workbench theme');
  if (previewTheme && workbenchTheme) throw new Error('Choose preview or workbench theme');
  if (previewTheme && (bridge || cjdiagService || revisionStore || verificationService || localCheckService || storageService || aiService)) throw new Error('Design previews cannot connect to workbench services');
  const voxel = previewTheme === 'voxel' || workbenchTheme === 'voxel';
  const activeRoutes = voxel ? new Map([...routes, ...voxelRoutes]) : routes;
  if (offlineDemo && !studentTrial) throw Error('Offline demos require an isolated offline session');
  const signatures=Boolean(bridge && (!studentTrial || offlineDemo));
  const cjdiag=signatures && cjdiagService?.health.available ? cjdiagService : null;
  const ownSource=()=>signatures && canCapture(localCheckService);
  const together=()=>ownSource() && typeof cjdiag?.explainTogether==='function';
  const supported={get sourceCapture(){return ownSource();},get together(){return together();},signatureHints:signatures,cjdiag:cjdiag?.health ?? {available:false}};
  let signatureService, reportSignatures;
  const showLibrary=!studentTrial || offlineDemo;
  const showResearch=Boolean(bridge && !studentTrial && !previewTheme);
  let researchRead;
  let storageExporting = false, storageScanning = false, activeWrites = 0;
  return createServer(async (req, res) => {
    const headers = {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      'Referrer-Policy': 'no-referrer'};
    const send = (code, body) => { if (!res.destroyed) res.writeHead(code, {...headers, 'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify(body)); };
    const address = req.socket.localPort;
    const expectedHost = `127.0.0.1:${address}`;
    if (req.headers.host !== expectedHost) { send(403, {error:'Invalid local host'}); return; }
    if (req.url?.startsWith('/api/')) {
      let writeHeld = false, exportHeld = false, scanHeld = false;
      try {
        if (req.method === 'GET' && req.url === '/api/health') {
          send(200, {...(bridge?.health ?? {available:false, code:'preview_only', detail:previewTheme ? '这是独立界面试稿，未连接编译与保存服务。请通过页面顶部“原工作台”继续实际操作；此处未检测本机 SDK。' : '静态记录预览，未配置仓颉核心。'}), token:bridge?.token, ...supported, busy:bridge?.busy ?? false,
            localCheck:localCheckService?.health ?? {available:false},
            verification:verificationService?.health ?? {available:false,code:'not_configured',detail:'当前服务尚未配置 Linux 容器验证；已保存修改仍可浏览。'}}); return;
        }
        // API data and mutation require the local origin plus a per-start token.
        // Regular cross-origin pages cannot read the token or add this header without preflight.
        if (!bridge || req.headers['x-doctor-token'] !== bridge.token ||
            (req.headers.origin && req.headers.origin !== `http://${expectedHost}`)) {
          send(403, {error:'请从本地 Doctor 页面操作。'}); return;
        }
        if (req.url==='/api/research') {
          if (!showResearch) {send(404,{error:'当前模式不提供实验复核。'});return;}
          if (req.method!=='GET') {send(405,{error:'实验回执只读。'});return;}
          try {
            researchRead??=import('./signature-line-results.mjs').then(module=>module.loadResearch(root));
            send(200,await researchRead);
          } catch {
            researchRead=undefined;
            send(503,{error:'实验材料不完整或校验失败，已停止显示。请使用含完整实验记录的正式项目。'});
          }
          return;
        }
        // Keep trial sessions offline even if a caller mistakenly supplied a configured AI service.
        if (studentTrial && req.url.startsWith('/api/ai/')) {
          if (req.method === 'GET' && req.url === '/api/ai/status') {
            send(200,{configured:false,detail:'学生试用使用离线文档，本场未启用模型。'});
          } else send(404,{error:'离线试用未启用 AI。'});
          return;
        }
        const writes = ['/api/local-sources','/api/probe','/api/compile-example','/api/retrieve','/api/revisions','/api/verifications','/api/local-checks','/api/ai/explain'];
        if (req.method === 'POST' && writes.includes(req.url)) {
          if (storageExporting) { send(409,{error:'正在整理材料，请待导出结束后重试。'}); return; }
          activeWrites++; writeHeld = true;
        }
        if(req.method==='GET' && req.url==='/api/ai/status'){
          send(200,aiService?.health??{configured:false,detail:'本地 AI 服务未配置。'});return;
        }
        if(req.method==='GET' && (req.url==='/api/ai/history' || req.url.startsWith('/api/ai/history/'))){
          if(!aiService){send(503,{error:'AI 记录服务未启动。'});return;}
          send(200,req.url==='/api/ai/history'?await aiService.history():await aiService.advice(req.url.slice('/api/ai/history/'.length)));return;
        }
        if(req.method==='POST' && req.url==='/api/ai/explain'){
          if(!aiService){send(503,{error:'本地 AI 服务未配置。'});return;}
          if(req.headers['content-type']!=='application/json'){send(415,{error:'Expected JSON'});return;}
          const chunks=[];let bytes=0;
          for await(const chunk of req){bytes+=chunk.length;if(bytes>2*1024*1024+16384){send(413,{error:'请求超过大小限制。'});return;}chunks.push(chunk);}
          let input;try{input=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{send(400,{error:'Invalid JSON'});return;}
          const controller=new AbortController(),cancel=()=>{if(!res.writableEnded)controller.abort();};res.on('close',cancel);
          try{send(200,await aiService.explain(input,controller.signal));}finally{res.removeListener('close',cancel);}return;
        }
        if (req.method === 'GET' && req.url === '/api/storage') {
          if (!storageService) { send(503,{error:'当前服务未配置存储概况。'}); return; }
          if (storageScanning) { send(409,{error:'正在统计存储，请稍后重试。'}); return; }
          storageScanning = true; scanHeld = true;
          send(200,await storageService.summary()); return;
        }
        if (req.method === 'POST' && req.url === '/api/evidence-export') {
          if (!storageService) { send(503,{error:'当前服务未配置材料导出。'}); return; }
          if (storageExporting || activeWrites || bridge.busy || verificationService?.active?.size) {
            send(409,{error:'本机任务或材料导出正在进行，请完成后重试。'}); return;
          }
          if (req.headers['content-type'] !== 'application/json') { send(415,{error:'Expected JSON'}); return; }
          storageExporting = true; exportHeld = true;
          const chunks = []; let bytes = 0;
          for await (const chunk of req) {
            bytes += chunk.length;
            if (bytes > 1024) { send(413,{error:'材料导出请求过大。'}); return; }
            chunks.push(chunk);
          }
          let input;
          try { input = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))); }
          catch { send(400,{error:'Invalid JSON'}); return; }
          if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== 1 || input.confirmed !== true) {
            send(400,{error:'请确认导出；只接受 confirmed:true，不接受路径或筛选条件。'}); return;
          }
          send(200,await storageService.exportEvidence()); return;
        }
        if (req.method === 'POST' && req.url === '/api/probe') {
          if (bridge.busy) { send(409, {error:'正在编译，请稍后检查环境。'}); return; }
          const native = await bridge.probe();
          if (verificationService) await verificationService.probe();
          send(200, {...native, token:bridge.token, ...supported, busy:bridge.busy,verification:verificationService?.health,localCheck:localCheckService?.health}); return;
        }
        if (req.method === 'GET' && req.url === '/api/history') { send(200, {...await bridge.history(),busy:bridge.busy}); return; }
        if(req.method==='POST' && ['/api/local-sources','/api/local-program'].includes(req.url)){
          const shared=req.url==='/api/local-program';
          if(shared && !together()){send(404,{error:'当前环境没有启用一起编译。'});return;}
          if(!signatures){send(404,{error:'当前模式未启用自带源码编译。'});return;}
          if(!ownSource()){send(503,{error:'本机单文件编译未就绪。'});return;}
          if(req.headers['content-type']!=='application/json'){send(415,{error:'Expected JSON'});return;}
          const chunks=[];let bytes=0;
          for await(const chunk of req){
            bytes+=chunk.length;
            if(bytes>(shared?8:1)*captureLimit){send(413,{error:'源码请求过大。'});return;}
            chunks.push(chunk);
          }
          let input;
          try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}
          catch{send(400,{error:'请提供 UTF-8 格式的源码内容。'});return;}
          const controller=new AbortController(),cancel=()=>{if(!res.writableEnded)controller.abort();};
          res.on('close',cancel);
          if(res.destroyed)controller.abort();
          try{send(200,shared?await captureTogether(localCheckService,cjdiag,input,controller.signal):
            await captureSource(localCheckService,input,controller.signal));}
          finally{res.removeListener('close',cancel);}
          return;
        }
        if (req.url === '/api/local-checks' || req.url.startsWith('/api/local-checks/')) {
          if (!localCheckService) { send(503,{error:'本机修改验证未启用。'}); return; }
          if(req.method==='GET' && /^\/api\/local-checks\/[a-f0-9]{32}\/trail$/.test(req.url)){
            if (signatures) reportSignatures??=(await import('./signature-hints.mjs')).createReportSignatures();
            send(200,await localCheckService.trail(req.url.split('/')[3],reportSignatures));return;
          }
          if(req.method==='GET' && req.url==='/api/local-checks'){send(200,await localCheckService.list());return;}
          if(req.method==='GET' && /^\/api\/local-checks\/[a-f0-9]{32}$/.test(req.url)){send(200,await localCheckService.get(req.url.slice('/api/local-checks/'.length)));return;}
          if(req.method==='POST' && req.url==='/api/local-checks'){
            if(req.headers['content-type']!=='application/json'){send(415,{error:'Expected JSON'});return;}
            const chunks=[];let bytes=0;
            for await(const chunk of req){bytes+=chunk.length;if(bytes>131072){send(413,{error:'验证请求过大。'});return;}chunks.push(chunk);}
            let input;try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}catch{send(400,{error:'Invalid JSON'});return;}
            const controller=new AbortController(),cancel=()=>{if(!res.writableEnded)controller.abort();};res.on('close',cancel);
            if(res.destroyed)controller.abort();
            try{send(200,await localCheckService.check(input,controller.signal));}finally{res.removeListener('close',cancel);}return;
          }
          send(404,{error:'Unknown local check API'});return;
        }
        if (req.url === '/api/verifications' || req.url.startsWith('/api/verifications/')) {
          if (!verificationService) { send(503,{error:'当前服务未配置修改验证记录。'}); return; }
          if (req.method === 'GET' && req.url === '/api/verifications') { send(200,{ ...await verificationService.list(), busy:bridge.busy }); return; }
          if (req.method === 'GET' && /^\/api\/verifications\/[a-f0-9]{32}$/.test(req.url)) {
            send(200,await verificationService.get(req.url.slice('/api/verifications/'.length))); return;
          }
          if (req.method === 'POST' && req.url === '/api/verifications') {
            if (req.headers['content-type'] !== 'application/json') { send(415,{error:'Expected JSON'}); return; }
            const chunks=[]; let bytes=0;
            for await (const chunk of req) {
              bytes += chunk.length;
              // JSON escaping may use six bytes per character; tests are bounded after decoding too.
              if (bytes > 1024*1024) { send(413,{error:'公开测试请求过大。'}); return; }
              chunks.push(chunk);
            }
            let input;
            try { input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))); }
            catch { send(400,{error:'Invalid JSON'}); return; }
            const controller=new AbortController();
            const cancel=()=> { if (!res.writableEnded) controller.abort(); };
            res.on('close',cancel);
            if (res.destroyed) controller.abort();
            try { send(200,await verificationService.verify(input,controller.signal)); }
            finally { res.removeListener('close',cancel); }
            return;
          }
          send(404,{error:'Unknown verification API'}); return;
        }
        if (req.url === '/api/revisions' || req.url.startsWith('/api/revisions/')) {
          if (!revisionStore) { send(503,{error:'修改记录存储尚未配置。'}); return; }
          if (req.method === 'GET' && req.url === '/api/revisions') { send(200,await revisionStore.list()); return; }
          if (req.method === 'GET' && /^\/api\/revisions\/[a-f0-9]{32}$/.test(req.url)) {
            send(200,await revisionStore.get(req.url.slice('/api/revisions/'.length))); return;
          }
          if (req.method === 'POST' && req.url === '/api/revisions') {
            if (req.headers['content-type'] !== 'application/json') { send(415,{error:'Expected JSON'}); return; }
            const chunks = []; let bytes = 0;
            for await (const chunk of req) {
              bytes += chunk.length;
              if (bytes > MAX_REVISION_BYTES) { send(413,{error:'修改记录超过大小限制。'}); return; }
              chunks.push(chunk);
            }
            let input;
            try { input = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))); }
            catch { send(400,{error:'Invalid JSON'}); return; }
            send(200,await revisionStore.save(input)); return;
          }
          send(404,{error:'Unknown revision API'}); return;
        }
        if (req.method === 'POST' && ['/api/retrieve','/api/retrieval-history','/api/signatures','/api/cjdiag'].includes(req.url)) {
          if (req.headers['content-type'] !== 'application/json') { send(415,{error:'Expected JSON'}); return; }
          const chunks = []; let bytes = 0;
          for await (const chunk of req) {
            bytes += chunk.length;
            if (bytes > 2 * 1024 * 1024 + 16384) { send(413,{error:'诊断记录超过大小限制。'}); return; }
            chunks.push(chunk);
          }
          let input;
          try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
          catch { send(400,{error:'Invalid JSON'}); return; }
          if (req.url==='/api/cjdiag') {
            if (!cjdiag) { send(404,{error:'当前模式未启用本地诊断说明。'}); return; }
            const controller=new AbortController();
            const cancel=()=>{ if(!res.writableEnded)controller.abort(); };
            res.on('close',cancel);
            if (res.destroyed) controller.abort();
            try { send(200,await cjdiag.explain(input,{checks:localCheckService,signal:controller.signal})); }
            finally { res.removeListener('close',cancel); }
            return;
          }
          if(req.url==='/api/signatures'){
            if(!signatures){ send(404,{error:'当前模式不提供签名匹配。'}); return; }
            signatureService??=(await import('./signature-hints.mjs')).createSignatureHints();
            send(200,await signatureService(input));return;
          }
          const recovery = req.url === '/api/retrieval-history';
          if (input && Object.hasOwn(input,'checkId')) {
            if (!localCheckService) { send(503,{error:'本机修改验证未启用。'}); return; }
            const validFields = recovery
              ? Object.keys(input).every(key => key === 'checkId' || key === 'retrievalId')
              : Object.keys(input).length === 2 && typeof input.query === 'string';
            if (!validFields || typeof input.checkId !== 'string' || !/^[a-f0-9]{32}$/.test(input.checkId)) {
              send(400,{error: recovery ? '请只提供验证编号和可选的检索编号。' : '请只提供验证编号和检索词。'}); return;
            }
            // Reload the exact checked revision. Never compile or run on lookup.
            let check;
            try { check = await localCheckService.get(input.checkId); }
            catch { send(422,{error:'无法核对本次验证记录，请重新验证当前副本。'}); return; }
            const record = localDiagnosticRecord(check);
            if (!record) { send(422,{error:'本次验证没有可检索的完整编译报错。'}); return; }
            input = recovery ? {record,...(Object.hasOwn(input,'retrievalId') ? {retrievalId:input.retrievalId} : {})}
              : {record,query:input.query,sourceContext:true};
          } else if (input?.record?.producer === 'trusted-local-check') {
            send(400,{error:'请使用本机验证编号核对修改后的报错。'});return;
          }
          if (recovery) {
            if(!bridge.root){send(503,{error:'未配置本机记录目录。'});return;}
            send(200,await recoverRetrieval(bridge.root,input));return;
          }
          const controller = new AbortController();
          const cancel = () => { if (!res.writableEnded) controller.abort(); };
          res.on('close',cancel);
          if (res.destroyed) controller.abort();
          try { send(200,await bridge.retrieve(input,controller.signal)); }
          finally { res.removeListener('close',cancel); }
          return;
        }
        if (req.method === 'POST' && req.url === '/api/compile-example') {
          if (req.headers['content-type'] !== 'application/json') { send(415, {error:'Expected JSON'}); return; }
          let body = '', bytes = 0;
          for await (const chunk of req) { bytes += chunk.length; if (bytes > 1024) { send(413, {error:'Request too large'}); return; } body += chunk.toString('utf8'); }
          let input;
          try { input = JSON.parse(body); } catch { send(400, {error:'Invalid JSON'}); return; }
          if (!input || Object.keys(input).length !== 1 || !EXAMPLE_IDS.includes(input.caseId)) { send(400, {error:'只接受已审核的样例编号，不接受源码或命令。'}); return; }
          const controller = new AbortController();
          const cancel = () => { if (!res.writableEnded) controller.abort(); };
          res.on('close', cancel);
          if (res.destroyed) controller.abort();
          try { send(200, await bridge.compile(input.caseId, controller.signal)); }
          finally { res.removeListener('close', cancel); }
          return;
        }
        send(404, {error:'Unknown API'}); return;
      } catch (e) { send(e.status || 500, {error:e.message,taskId:e.taskId,taskState:e.taskState,retrievalId:e.retrievalId,verificationId:e.verificationId,verificationState:e.verificationState}); return; }
      finally { if (writeHeld) activeWrites--; if (exportHeld) storageExporting = false; if (scanHeld) storageScanning = false; }
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, {...headers, Allow: 'GET, HEAD'}).end(); return; }
    const path = req.url?.split('?')[0];
    const batchFile=path==='/downloads/cjdiag-batch.zip';
    if (!showLibrary && (batchFile || ['/library','/downloads/cjdiag-starter.zip'].includes(path))) {
      res.writeHead(404,headers).end('Not found');return;
    }
    if (batchFile || path==='/downloads/cjdiag-starter.zip') {
      let data;
      const name=batchFile?batchName:starterName,read=batchFile?readBatchProject:readStarter;
      try {data=await read(join(root,'target','debug',name));}
      catch {res.writeHead(404,headers).end('Example project unavailable');return;}
      res.writeHead(200,{...headers,'Content-Type':'application/zip','Content-Length':data.length,
        'Content-Disposition':'attachment; filename="'+name+'"'});
      res.end(req.method==='HEAD'?undefined:data);return;
    }
    if (path==='/research' && !showResearch) {res.writeHead(404,headers).end('Not found');return;}
    const route = activeRoutes.get(path);
    if (!route) { res.writeHead(404, headers).end('Not found'); return; }
    try {
      let body = await readFile(resolve(root, route[0]));
      const page = pageRoutes.get(path);
      if (page) body = body.toString('utf8').replace(/(<body\b[^>]*\bdata-page=")[^"]*(")/, `$1${page.path.slice(1)}$2`);
      if (page && !showLibrary) body=body.replace(/<!-- library-start -->[\s\S]*?<!-- library-end -->/g,'');
      if (page && !showResearch) body=body.replace(/<!-- research-nav -->[\s\S]*?<!-- end-research-nav -->/,'')
        .replace(/<!-- research-page -->[\s\S]*?<!-- end-research-page -->/,'');
      if (page && studentTrial && !offlineDemo) body=body.replace(/<option value="api_slice">[^<]*<\/option>/,'');
      if (page && studentTrial) body=body
        .replace('id="ai-nav-state" class="nav-state">未连接','id="ai-nav-state" class="nav-state" data-trial>离线')
        .replace('id="trial-ai-note" class="panel" hidden','id="trial-ai-note" class="panel"')
        .replace('aria-labelledby="ai-title"','aria-label="离线试用说明"');
      if (page && voxel) body = applyVoxelTheme(body, {preview:previewTheme === 'voxel', studentTrial});
      if (page && offlineDemo) body=body.replace('<body ','<body data-offline-demo ')
        .replace('学生试用 · 本场独立记录','离线演示 · 本场独立记录')
        .replace('>离线试用<','>离线演示<').replace('试用包没有启用模型调用','演示包没有启用模型调用');
      if (page) body = applyCompanion(body, root);
      res.writeHead(200, {...headers, 'Content-Type': route[1]});
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch { res.writeHead(503, headers).end('Preview file is unavailable. Run the fixture capture script.'); }
  });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const offlineDemo = process.argv.includes('--offline-demo');
  const studentTrial = offlineDemo || process.argv.includes('--student-trial');
  if (studentTrial && (process.platform !== 'win32' || !process.env.LOCALAPPDATA)) {
    throw new Error('学生试用需要 Windows 本机运行环境。');
  }
  const port = studentTrial ? 0 : Number(process.env.DOCTOR_PREVIEW_PORT || 8765);
  if (!studentTrial && (!Number.isInteger(port) || port < 1024 || port > 65535)) throw new Error('Invalid preview port');
  const workspace = studentTrial
    ? await createStudentWorkspace(join(process.env.LOCALAPPDATA, 'CangjieDoctor', 'student-trials'))
    : root;
  const executable = process.env.DOCTOR_BINARY || join(root, 'target/debug', process.platform === 'win32' ? 'doctor.exe' : 'doctor');
  const compiler = process.env.DOCTOR_COMPILER || (process.env.CANGJIE_HOME ? join(process.env.CANGJIE_HOME, 'bin', process.platform === 'win32' ? 'cjc.exe' : 'cjc') : null);
  const executor = studentTrial
    ? (exe, args, options) => runNative(exe, args, {...options, env:localEnvironment()})
    : runNative;
  const bridge = new NativeBridge({root:workspace, executable, compiler, executor});
  await bridge.probe();
  const revisionStore = new RevisionStore(workspace);
  const verificationService = new VerificationService({root:workspace,revisionStore,core:executable,image:studentTrial ? undefined : process.env.DOCTOR_SANDBOX_IMAGE,bridge});
  await verificationService.probe();
  const localCheckService = new LocalCheckService({root:workspace,bridge,revisionStore,enabled:process.env.DOCTOR_LOCAL_CHECK !== '0'});
  if (studentTrial && !localCheckService.health.available) {
    throw new Error('学生试用未开始。' + (bridge.health.available ? '本机修改验证已关闭，请检查 DOCTOR_LOCAL_CHECK 设置。' : bridge.health.detail));
  }
  await localCheckService.loadExamples();
  const workbenchTheme = studentTrial ? 'voxel' : process.env.DOCTOR_WORKBENCH_THEME || 'voxel';
  const config = studentTrial ? {ready:false, detail:'学生试用使用离线文档，本场未启用模型。'} : await loadAIConfig(root);
  const aiService = new AIService({root:workspace,config});
  const cjdiagService = (!studentTrial || offlineDemo) ? await openCjdiag(root) : null;
  const server = makeServer({bridge,cjdiagService,revisionStore,verificationService,localCheckService,workbenchTheme,aiService,studentTrial,offlineDemo});
  server.on('error', e => { console.error(e.message); process.exitCode = 1; });
  server.listen(port, '127.0.0.1', () => {
    if (studentTrial) {
      const url = `http://127.0.0.1:${server.address().port}/diagnostics`;
      console.log(`${offlineDemo?'离线演示入口':'学生试用入口'}  ${url}\n本场文件夹    ${workspace}\n结束后关闭本场标签，按 Ctrl+C 停止服务。下一位同学请重新启动。`);
      // In a private acceptance session the parent owns stdin. Stop this
      // server when that pipe closes, including if the parent is interrupted.
      if (process.argv.includes('--no-browser') && process.env.DOCTOR_SESSION_PIPE==='1' && !process.stdin.isTTY) {
        process.stdin.once('end', () => {
          server.close();
          server.closeAllConnections();
        });
        process.stdin.resume();
      }
      if (!process.argv.includes('--no-browser')) {
        const browser = spawn(join(process.env.SystemRoot, 'explorer.exe'), [url], {stdio:'ignore', windowsHide:true});
        browser.once('error', () => console.error('请复制上方试用网址，在本机浏览器打开。'));
        browser.unref();
      }
      return;
    }
    console.log(`Doctor workbench: http://127.0.0.1:${port}/tutorial (Ctrl+C to stop)`);
    console.log(`Native compiler: ${bridge.health.available ? 'ready' : 'unavailable'}; trusted local check: ${localCheckService.health.available ? 'ready' : 'unavailable'}`);
    console.log(`Isolated container tests: ${verificationService.health.available ? 'ready' : 'not configured (optional; local check is separate)'}`);
    if (!studentTrial || offlineDemo) console.log(cjdiagService ? 'Offline guidance: cjdiag '+cjdiagService.health.version : 'Offline guidance: original diagnostics (optional cjdiag not loaded)');
    if (!bridge.health.available) console.log(bridge.health.detail);
  });
}
