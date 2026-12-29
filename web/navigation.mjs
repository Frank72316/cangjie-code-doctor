// Independent workspace routes share the current in-memory record and editor.
export const PAGE_ROUTES = Object.freeze([
  {path:'/tutorial', id:'usage-guide', label:'使用教程', title:'使用教程与简介'},
  {path:'/diagnostics', id:'workspace', label:'编译诊断', title:'编译诊断工作台'},
  {path:'/documents', id:'document-evidence', label:'文档依据', title:'官方文档依据'},
  {path:'/verify', id:'verification-page', label:'进阶容器测试', title:'进阶容器测试'},
  {path:'/library', id:'library', label:'开源库接入', title:'接入离线仓颉库 cjdiag'},
  {path:'/ai', id:'ai-assistant', label:'AI 助手', title:'AI 助手与连接设置'},
  {path:'/records', id:'evidence', label:'记录与报告', title:'记录与报告'},
  {path:'/research', id:'research', label:'实验复核', title:'文档检索与修复实验'},
  {path:'/history', id:'task-history', label:'任务历史', title:'本机编译历史'}
].map(Object.freeze));

export function initNavigation() {
  const toggle=document.getElementById('nav-toggle');
  const mobile=window.matchMedia('(max-width:590px)');
  function menu(open) {
    document.querySelector('.sidebar').classList.toggle('nav-open',open);
    toggle.setAttribute('aria-expanded',String(open));
    toggle.textContent=open?'收起导航':'打开导航';
  }
  toggle.addEventListener('click',()=>menu(toggle.getAttribute('aria-expanded')!=='true'));
  mobile.addEventListener('change',()=>menu(false));
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape' && toggle.getAttribute('aria-expanded')==='true'){menu(false);toggle.focus();}
  });
  // A restricted session may remove a section, including the old hash target.
  const visibleRoutes=PAGE_ROUTES.filter(route=>document.getElementById(route.id));
  const byPath = new Map(visibleRoutes.map(route => [route.path, route]));
  const byHash = new Map(visibleRoutes.map(route => [`#${route.id}`, route]));
  const resolveRoute = value => {
    let url;
    try { url = new URL(value, window.location.href); } catch { return null; }
    if (url.origin !== window.location.origin) return null;
    // Old bookmarks used section anchors. Migrate them to the matching page URL.
    if (byHash.has(url.hash)) return byHash.get(url.hash);
    return byPath.get(url.pathname === '/' ? PAGE_ROUTES[0].path : url.pathname) ?? null;
  };
  const render = route => {
    menu(false);
    if(document.body.dataset.page!==route.path.slice(1))document.getElementById('feedback').hidden=true;
    document.querySelectorAll('.action-menu[open]').forEach(menu => { menu.open = false; });
    document.body.dataset.page = route.path.slice(1);
    for (const page of document.querySelectorAll('[data-page-view]')) page.hidden = page.id !== route.id;
    // Page listeners enable actions according to the newly visible workspace.
    document.dispatchEvent(new CustomEvent('doctor-page',{detail:route.path}));
    for (const link of document.querySelectorAll('.nav-item[data-route]')) {
      const active = resolveRoute(link.href) === route;
      link.classList.toggle('active', active);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    document.getElementById('section-name').textContent = route.label;
    updateJourney();
    document.title = `${route.title} · Doctor`;
    document.getElementById('main-content').focus({preventScroll:true});
    window.scrollTo({top:0, left:0, behavior:'instant'});
  };
  const navigate = path => {
    const route = resolveRoute(path);
    if (!route) return false;
    if (window.location.pathname !== route.path || window.location.search || window.location.hash) {
      window.history.pushState(null, '', route.path);
    }
    render(route);
    return true;
  };
  const showLocation = () => {
    const route = resolveRoute(window.location.href);
    if (!route) return;
    if (window.location.pathname === '/' || byHash.has(window.location.hash)) {
      window.history.replaceState(window.history.state, '', route.path);
    }
    render(route);
  };
  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest?.('a[data-route]');
    if (!link || link.hasAttribute('download') || (link.target && link.target !== '_self') || !resolveRoute(link.href)) return;
    event.preventDefault();
    navigate(link.href);
    if(link.hasAttribute('data-edit-step')) {
      const editor=document.getElementById('source');
      editor.focus({preventScroll:true});
      editor.scrollIntoView({block:'center'});
    }
  });
  window.addEventListener('popstate', showLocation);
  window.addEventListener('hashchange', () => {
    if (byHash.has(window.location.hash)) showLocation();
  });
  showLocation();
  return {navigate};
}

let editing=false;
export function updateJourney(changed=editing) {
  editing=changed;
  const path='/'+document.body.dataset.page;
  for (const item of document.querySelectorAll('[data-journey-path]')) {
    const here=item.dataset.journeyPath===path;
    const active=here && (path!=='/diagnostics' || item.hasAttribute('data-edit-step')===editing);
    if(active)item.setAttribute('aria-current','step');
    else item.removeAttribute('aria-current');
  }
}
