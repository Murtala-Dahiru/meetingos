/* MeetingOS single-file runner — re-wires the captured production DOM.
   Every route below is the app's real rendered markup; this layer restores
   the interactions: routing, forms, overlays, and local persistence. */
(function () {
  'use strict';

  // ─────────────────────────────────────────────────────────── helpers
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var T = function (id) { return document.getElementById('t-' + id); };
  var frag = function (id) { return T(id).content.cloneNode(true); };
  var el = function (html) {
    var t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  };
  var esc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var delay = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  // ─────────────────────────────────────────────────────────── storage
  var K = {
    prefs: 'meetingos:preferences:v1',
    draft: 'meetingos:onboarding-draft:v1',
    sidebar: 'meetingos:sidebar-collapsed',
    notif: 'meetingos:notification-prefs'
  };
  var store = {
    get: function (k, d) {
      try { var v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; }
    },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
    remove: function (k) { try { localStorage.removeItem(k); } catch (e) {} }
  };

  var defaultPrefs = {
    profile: { name: '', email: '', role: '', timezone: '' },
    workspace: { name: 'Personal Workspace', kind: 'personal', type: '' },
    timeFormat: '12h', weekStart: 'monday'
  };
  var prefs = (function () {
    var p = store.get(K.prefs, null);
    if (!p) return JSON.parse(JSON.stringify(defaultPrefs));
    return {
      profile: Object.assign({}, defaultPrefs.profile, p.profile || {}),
      workspace: Object.assign({}, defaultPrefs.workspace, p.workspace || {}),
      timeFormat: p.timeFormat || '12h', weekStart: p.weekStart || 'monday'
    };
  })();
  function savePrefs() { store.set(K.prefs, prefs); }

  // ─────────────────────────────────────────────────────────── validation
  var EMAIL_RE = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
  function vEmail(v) {
    var e = v.trim();
    if (!e) return 'Enter your email address.';
    if (!EMAIL_RE.test(e)) return 'Enter a valid email address, like name@company.com.';
    return null;
  }
  function vPassword(v) {
    if (!v) return 'Enter a password.';
    if (v.length < 8) return 'Use at least 8 characters.';
    if (!/[a-zA-Z]/.test(v) || !/[0-9]/.test(v)) return 'Include at least one letter and one number.';
    return null;
  }
  function vMatch(p, c) {
    if (!c) return 'Re-enter your password.';
    if (p !== c) return "Passwords don't match.";
    return null;
  }
  function vName(v) {
    var n = v.trim();
    if (!n) return 'Enter your full name.';
    if (n.length < 2) return 'Your name needs at least 2 characters.';
    return null;
  }
  function vOrgName(v) {
    var n = v.trim();
    if (!n) return 'Enter an organization name.';
    if (n.length < 2) return 'Organization names need at least 2 characters.';
    if (n.length > 60) return 'Keep organization names under 60 characters.';
    return null;
  }
  function vJoinCode(v) {
    var c = v.trim();
    if (!c) return 'Enter an invite code.';
    if (!/^[A-Z0-9]{6,10}$/i.test(c)) return 'Invite codes are 6–10 letters and numbers, like HX4K2P.';
    return null;
  }

  // ─────────────────────────────────────────────────────────── constants
  var M = window.MOS; // injected fragments + icons
  var ROLES = ['Leadership', 'Product', 'Engineering', 'Design', 'Marketing', 'Sales', 'Customer Success', 'Operations', 'Consulting', 'Other'];
  var ORG_TYPES = ['Company', 'Team within a company', 'Agency or consultancy', 'Community or non-profit', 'Other'];
  var TIMEZONES = ['UTC', 'America/Los_Angeles', 'America/Denver', 'America/Chicago', 'America/New_York', 'America/Sao_Paulo', 'Europe/London', 'Europe/Paris', 'Europe/Berlin', 'Europe/Madrid', 'Europe/Warsaw', 'Europe/Istanbul', 'Africa/Lagos', 'Africa/Johannesburg', 'Asia/Dubai', 'Asia/Karachi', 'Asia/Kolkata', 'Asia/Bangkok', 'Asia/Singapore', 'Asia/Shanghai', 'Asia/Tokyo', 'Asia/Seoul', 'Australia/Sydney', 'Pacific/Auckland'];
  function tzLabel(z) { return z.replace(/_/g, ' ').replace('/', ' / '); }

  var BC = {
    home: 'Home', inbox: 'Inbox', calendar: 'Calendar', meetings: 'Meetings',
    memory: 'Memory', people: 'People', settings: 'Settings', profile: 'Profile',
    appearance: 'Appearance', notifications: 'Notifications', organization: 'Organization',
    members: 'Members', integrations: 'Integrations', security: 'Security'
  };

  var APP_TEMPLATES = {
    '/home': 'home', '/inbox': 'inbox', '/calendar': 'calendar', '/meetings': 'meetings',
    '/memory': 'memory', '/people': 'people',
    '/settings': 'settings-overview', '/settings/profile': 'settings-profile',
    '/settings/appearance': 'settings-appearance', '/settings/notifications': 'settings-notifications',
    '/settings/organization': 'settings-organization', '/settings/members': 'settings-members',
    '/settings/integrations': 'settings-integrations', '/settings/security': 'settings-security'
  };
  var TITLES = {
    '/': 'MeetingOS', '/sign-in': 'Sign in · MeetingOS', '/sign-up': 'Create account · MeetingOS',
    '/forgot-password': 'Forgot password · MeetingOS', '/reset-password': 'Reset password · MeetingOS',
    '/verify-email': 'Verify email · MeetingOS', '/onboarding': 'Get started · MeetingOS',
    '/home': 'Home & Today · MeetingOS', '/inbox': 'Universal Inbox · MeetingOS',
    '/calendar': 'Calendar & Scheduling · MeetingOS', '/meetings': 'Meetings & Video · MeetingOS',
    '/memory': 'AI Intelligence & Memory · MeetingOS', '/people': 'People & Relationships · MeetingOS',
    '/settings': 'Settings · MeetingOS'
  };

  var PALETTE_ROUTES = {
    'Home & Today': '/home', 'Universal Inbox': '/inbox', 'Calendar & Scheduling': '/calendar',
    'Meetings & Video': '/meetings', 'AI Intelligence & Memory': '/memory', 'People & Relationships': '/people',
    'Organization & Settings': '/settings', 'Profile settings': '/settings/profile', 'Integrations': '/settings/integrations',
    'Open the meeting workspace preview': '/meetings/preview', 'Re-run onboarding': '/onboarding',
    'Go to inbox': '/inbox', 'Sign out': '/sign-in'
  };
  var USERMENU_ROUTES = {
    'Profile': '/settings/profile', 'Preferences': '/settings/appearance', 'Workspace settings': '/settings',
    'Organization': '/settings/organization', 'MeetingOS website': '/', 'Sign out': '/sign-in'
  };
  var QUICKCREATE_ROUTES = {
    'New meeting': '/meetings/preview', 'New event': '/calendar', 'New message': '/inbox', 'New contact': '/people'
  };
  var WSMENU_ROUTES = { 'Organization setup': '/onboarding', 'Organization settings': '/settings/organization' };

  // ─────────────────────────────────────────────────────────── state
  var currentPath = '/';
  var collapsedByUser = store.get(K.sidebar, false);
  var calCursor = new Date();
  var wsState = { micOn: true, cameraOn: true, notes: '' };
  var overlayStack = [];

  function isTablet() {
    return window.matchMedia('(min-width: 768px) and (max-width: 1023px)').matches;
  }
  function isAppRoute(path) {
    return !!APP_TEMPLATES[path] || (path.indexOf('/meetings/') === 0 && path.split('/').length === 3);
  }

  // ─────────────────────────────────────────────────────────── toast engine
  var toastViewport = null;
  function initToasts() {
    toastViewport = el(M.toastViewport);
    document.body.appendChild(toastViewport);
  }
  function toast(opts) {
    var variant = opts.variant || 'default';
    var node = el(variant === 'success' ? M.toastSuccess : M.toastInfo);
    var title = node.querySelector('.font-semibold');
    if (title) title.textContent = opts.title;
    var desc = node.querySelector('.leading-relaxed');
    if (desc) desc.textContent = opts.description || '';
    toastViewport.appendChild(node);
    var killed = false;
    var kill = function () {
      if (killed) return; killed = true;
      node.setAttribute('data-state', 'closed');
      setTimeout(function () { node.remove(); }, 180);
    };
    var close = node.querySelector('button');
    if (close) close.addEventListener('click', kill);
    setTimeout(kill, opts.duration || 5000);
  }

  // ─────────────────────────────────────────────────────────── overlays
  function openOverlay(nodes, opts) {
    opts = opts || {};
    var wrap = document.createElement('div');
    wrap.className = 'mos-overlay';
    nodes.forEach(function (n) { wrap.appendChild(n); });
    document.body.appendChild(wrap);
    if (opts.lockScroll) document.body.style.overflow = 'hidden';
    var entry = { wrap: wrap, lockScroll: !!opts.lockScroll, dismissable: !!opts.dismissable, onclose: opts.onclose, ev: opts.ev || null };
    overlayStack.push(entry);
    return entry;
  }
  function closeTop() {
    var o = overlayStack.pop();
    if (!o) return false;
    $$('[data-state="open"]', o.wrap).forEach(function (n) { n.setAttribute('data-state', 'closed'); });
    setTimeout(function () { o.wrap.remove(); }, 170);
    if (o.lockScroll) document.body.style.overflow = '';
    if (o.onclose) o.onclose();
    return true;
  }
  function closeAllOverlays() { while (overlayStack.length) closeTop(); }

  function positionMenu(trigger, wrapper, side, align) {
    var r = trigger.getBoundingClientRect();
    var w = wrapper.offsetWidth, h = wrapper.offsetHeight;
    wrapper.style.position = 'fixed';
    wrapper.style.margin = '0';
    if (side === 'top') wrapper.style.bottom = (window.innerHeight - r.top + 6) + 'px';
    else wrapper.style.top = Math.min(r.bottom + 6, window.innerHeight - h - 8) + 'px';
    if (align === 'end') { wrapper.style.right = Math.max(8, window.innerWidth - r.right) + 'px'; wrapper.style.left = 'auto'; }
    else { wrapper.style.left = r.left + 'px'; wrapper.style.right = 'auto'; }
  }
  var MENU_PATCHERS = {
    usermenu: function (wrapper) {
      var spans = $$('[role="menu"] .truncate, [role="menu"] span.block', wrapper);
      var name = prefs.profile.name.trim() || 'You';
      var email = prefs.profile.email.trim() || 'Personal workspace';
      var labelSpans = $$('[role="menu"] span', wrapper).filter(function (s) { return s.className.indexOf('truncate') !== -1; });
      if (labelSpans.length >= 2) { labelSpans[0].textContent = name; labelSpans[1].textContent = email; }
    },
    wsmenu: function (wrapper) {
      var wsName = prefs.workspace.name || 'Personal Workspace';
      var badge = wrapper.querySelector('.size-4\\.5, [class*="size-4.5"]');
      if (badge) badge.textContent = wsInitials(wsName);
      var label = $$('[role="menuitem"] .truncate', wrapper)[0];
      if (label) label.textContent = wsName;
    }
  };

  function openMenu(trigger, templateId, routes, side, align, onOpen, ev) {
    var wrapper = frag(templateId).firstElementChild;
    if (!wrapper) wrapper = frag(templateId).querySelector('[data-radix-popper-content-wrapper]');
    if (MENU_PATCHERS[templateId]) MENU_PATCHERS[templateId](wrapper);
    $$('[role="menuitem"], [role="menuitemcheckbox"]', wrapper).forEach(function (item) {
      item.addEventListener('click', function () {
        var label = item.textContent.replace(/Coming soon|Soon|Current/g, '').trim();
        closeAllOverlays();
        var route = routes[label];
        if (route) location.hash = '#' + route;
      });
    });
    var entry = openOverlay([wrapper], { dismissable: true, ev: ev });
    positionMenu(trigger, wrapper, side, align);
    if (onOpen) onOpen(wrapper);
    return entry;
  }

  function openDialogFromTemplate(templateId, opts) {
    var kids = Array.prototype.filter.call(T(templateId).content.childNodes, function (n) { return n.nodeType === 1; });
    var entry = openOverlay(kids, { lockScroll: true });
    var dialog = entry.wrap.querySelector('[role="dialog"]');
    if (dialog) {
      setTimeout(function () { dialog.focus(); }, 30);
      // clicking the overlay (outside the dialog) closes, like Radix
      entry.wrap.addEventListener('click', function (e) {
        if (!e.target.closest('[role="dialog"]')) closeTop();
      });
    }
    return entry;
  }

  // ─────────────────────────────────────────────────────────── router
  function parseHash() {
    var h = (location.hash || '').replace(/^#/, '') || '/';
    var parts = h.split('?');
    var query = {};
    (parts[1] || '').split('&').forEach(function (kv) {
      if (!kv) return;
      var p = kv.split('=');
      query[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || '');
    });
    return { path: parts[0] || '/', query: query };
  }
  function navigate(path) { location.hash = '#' + path; }

  function render() {
    var parsed = parseHash();
    var path = parsed.path, query = parsed.query;
    currentPath = path;
    closeAllOverlays();
    var app = $('#mos-app');
    app.innerHTML = '';

    var title = TITLES[path];
    if (path.indexOf('/meetings/') === 0 && path.split('/').length === 3) title = 'Meeting workspace · MeetingOS';
    if (path.indexOf('/settings/') === 0) title = (BC[path.split('/')[2]] || 'Settings') + ' · MeetingOS';
    document.title = title || 'MeetingOS';
    window.onscroll = null;

    if (path === '/' ) { app.appendChild(frag('landing')); bindLanding(); }
    else if (path === '/sign-in') { app.appendChild(frag('signin')); bindAuth('signin', query); }
    else if (path === '/sign-up') { app.appendChild(frag('signup')); bindAuth('signup', query); }
    else if (path === '/forgot-password') { app.appendChild(frag('forgot')); bindAuth('forgot', query); }
    else if (path === '/reset-password') {
      app.appendChild(frag(query.token ? 'reset-valid' : 'reset-invalid'));
      bindAuth(query.token ? 'reset-valid' : 'reset-invalid', query);
    }
    else if (path === '/verify-email') { app.appendChild(frag('verify')); bindVerify(query); }
    else if (path === '/onboarding') { renderOnboarding(); }
    else if (isAppRoute(path)) { renderApp(path); }
    else { app.appendChild(frag('landing')); bindLanding(); }
    window.scrollTo(0, 0);
  }

  // ─────────────────────────────────────────────────────────── app shell
  function renderApp(path) {
    var mainId = APP_TEMPLATES[path] || 'workspace';
    var shell = el('<div class="flex min-h-svh bg-surface"></div>');
    shell.appendChild(el(M.skipLink));
    shell.appendChild(el(M.asideExpanded));
    var col = el('<div class="flex min-w-0 flex-1 flex-col"></div>');
    col.appendChild(el(M.header));
    var main = el('<main id="main-content" class="flex-1"></main>');
    main.appendChild(frag(mainId));
    col.appendChild(main);
    shell.appendChild(col);
    $('#mos-app').appendChild(shell);

    renderBreadcrumbs(path);
    applySidebarState();
    markActiveNav(path);
    personalize();
    bindShell();
    bindMain(mainId, path, {});
  }

  function renderBreadcrumbs(path) {
    var segs = path.split('/').filter(Boolean);
    var items = [], cum = '';
    segs.forEach(function (s) {
      cum += '/' + s;
      var label = BC[s], short;
      if (!label) {
        if (segs[0] === 'meetings' && segs.length === 2) { label = 'Meeting workspace'; short = 'Meeting'; }
        else label = s.split('-').map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join(' ');
      }
      items.push({ label: label, short: short, href: cum });
    });
    if (!items.length) items.push({ label: 'Home', href: '/home' });

    var holder = $('nav[aria-label="Breadcrumb"]');
    if (!holder) return;
    var html = '<ol class="flex min-w-0 items-center gap-1.5 text-sm">';
    items.forEach(function (item, i) {
      var isLast = i === items.length - 1;
      html += '<li class="flex min-w-0 items-center gap-1.5' + (isLast ? '' : ' hidden sm:flex') + '">';
      if (i > 0) html += M.chevron;
      if (isLast) {
        html += '<span aria-current="page" class="truncate font-medium text-foreground">';
        if (isLast && item.short) {
          html += '<span class="sm:hidden">' + esc(item.short) + '</span><span class="hidden sm:inline">' + esc(item.label) + '</span>';
        } else html += esc(item.label);
        html += '</span>';
      } else {
        html += '<a href="' + item.href + '" class="truncate text-muted-foreground transition-colors hover:text-foreground hover:underline hover:underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:rounded-sm">' + esc(item.label) + '</a>';
      }
      html += '</li>';
    });
    html += '</ol>';
    holder.innerHTML = html;
  }

  function applySidebarState() {
    var aside = $('aside');
    if (!aside) return;
    var want = collapsedByUser || isTablet();
    var current = aside.className.indexOf('w-[68px]') !== -1;
    if (want !== current) {
      var next = el(want ? M.asideCollapsed : M.asideExpanded);
      aside.replaceWith(next);
    }
    var btn = $('button[aria-label="Collapse sidebar"], button[aria-label="Expand sidebar"]');
    if (btn && btn.parentElement) btn.parentElement.classList.add('mos-collapse-btn');
  }

  function markActiveNav(path) {
    $$('aside nav a').forEach(function (a) {
      var href = a.getAttribute('href') || '';
      var active = path === href || (href !== '/' && path.indexOf(href + '/') === 0);
      a.classList.toggle('bg-brand-50', active);
      a.classList.toggle('text-brand-700', active);
      a.classList.toggle('text-muted-foreground', !active);
      a.classList.toggle('hover:bg-surface-strong', !active);
      a.classList.toggle('hover:text-foreground', !active);
      if (active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
  }

  function initials(name) {
    var parts = name.trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '–';
    return ((parts[0][0] || '') + (parts.length > 1 ? (parts[parts.length - 1][0] || '') : '')).toUpperCase();
  }
  function wsInitials(name) {
    var parts = (name || '').split(/\s+/).slice(0, 2);
    return parts.map(function (w) { return w.charAt(0).toUpperCase(); }).join('') || 'M';
  }

  function personalize() {
    var name = prefs.profile.name.trim() || 'You';
    var email = prefs.profile.email.trim() || 'Personal workspace';
    var wsName = prefs.workspace.name || 'Personal Workspace';

    $$('button[aria-label^="Account menu for"]').forEach(function (b) {
      b.setAttribute('aria-label', 'Account menu for ' + name);
      var strong = b.querySelector('.text-xs.font-semibold');
      if (strong) strong.textContent = name;
      var sub = b.querySelector('.text-2xs');
      if (sub) sub.textContent = email;
      var av = b.querySelector('.rounded-full');
      if (av) av.textContent = initials(name);
    });
    $$('button[aria-label^="Workspace:"]').forEach(function (b) {
      b.setAttribute('aria-label', 'Workspace: ' + wsName + '. Switch workspace.');
      var badge = b.querySelector('.size-5');
      if (badge) badge.textContent = wsInitials(wsName);
      var label = b.querySelector('.truncate');
      if (label) label.textContent = wsName;
    });
  }

  function bindShellAside() {
    // bindings that must survive an aside swap (collapse/expand)
    $$('aside button[aria-label="Search MeetingOS"]').forEach(function (b) {
      b.addEventListener('click', openPalette);
    });
    $$('aside button[aria-label^="Account menu for"]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        openMenu(b, 'usermenu', USERMENU_ROUTES, 'top', 'end', null, e);
      });
    });
    var ws = $('aside button[aria-label^="Workspace:"]');
    if (ws) ws.addEventListener('click', function (e) { openMenu(ws, 'wsmenu', WSMENU_ROUTES, 'bottom', 'start', null, e); });
    rebindCollapse();
  }
  function bindShell() {
    bindShellAside();
    var mobSearch = $('button[aria-label="Search"]');
    if (mobSearch) mobSearch.addEventListener('click', openPalette);
    $$('header button[aria-label^="Account menu for"]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        openMenu(b, 'usermenu', USERMENU_ROUTES, 'bottom', 'end', null, e);
      });
    });
    var qc = $('button[aria-label="Create new"]');
    if (qc) qc.addEventListener('click', function (e) { openMenu(qc, 'quickcreate', QUICKCREATE_ROUTES, 'bottom', 'end', null, e); });
    var bell = $('button[aria-label="Notifications"]');
    if (bell) bell.addEventListener('click', function (e) { openMenu(bell, 'notif', {}, 'bottom', 'end', null, e); });
    // mobile nav drawer
    var mob = $('button[aria-label="Open navigation"]');
    if (mob) mob.addEventListener('click', function () { openDialogFromTemplate('mobilenav'); bindDrawerNav(); });
  }
  function rebindCollapse() {
    var btn = $('button[aria-label="Collapse sidebar"], button[aria-label="Expand sidebar"]');
    if (!btn) return;
    btn.addEventListener('click', function () {
      collapsedByUser = !collapsedByUser;
      store.set(K.sidebar, collapsedByUser);
      applySidebarState();
      markActiveNav(currentPath);
      personalize();
      bindShellAside();
    });
  }
  function bindDrawerNav() {
    var top = overlayStack[overlayStack.length - 1];
    if (!top) return;
    top.wrap.addEventListener('click', function (e) {
      if (e.target.closest('a')) closeTop();
      var closeBtn = e.target.closest('button[aria-label="Close"], button[aria-label="Close menu"]');
      if (closeBtn) closeTop();
    });
  }

  // ─────────────────────────────────────────────────────────── command palette
  var paletteOpen = false;
  function openPalette() {
    if (paletteOpen) return;
    paletteOpen = true;
    var entry = openDialogFromTemplate('palette');
    entry.onclose = function () { paletteOpen = false; };
    var dialog = entry.wrap.querySelector('[role="dialog"]');
    var input = dialog ? dialog.querySelector('input') : null;
    if (dialog) {
      // ensure the no-results empty state exists (built from CommandEmpty's classes)
      var empty = dialog.querySelector('[cmdk-empty]');
      if (!empty) {
        empty = el('<div class="py-8 text-center text-sm text-subtle-foreground" cmdk-empty="" role="presentation">No results found.</div>');
        var list = dialog.querySelector('[cmdk-list]') || dialog.querySelector('[role="listbox"]');
        if (list) list.appendChild(empty);
      }
      $$('[cmdk-item]', dialog).forEach(function (item) {
        item.addEventListener('click', function () {
          var label = item.textContent.trim();
          closeAllOverlays();
          var route = PALETTE_ROUTES[label];
          if (route) navigate(route);
        });
      });
    }
    if (input) {
      setTimeout(function () { input.focus(); }, 30);
      input.addEventListener('input', function () { filterPalette(dialog, input.value); });
      dialog.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          var first = dialog.querySelector('[cmdk-item]:not(.mos-hidden)');
          if (first) first.click();
        }
      });
    }
  }
  function filterPalette(dialog, q) {
    q = q.trim().toLowerCase();
    var any = false;
    $$('[cmdk-group]', dialog).forEach(function (g) {
      var visible = 0;
      $$('[cmdk-item]', g).forEach(function (item) {
        var hay = ((item.getAttribute('data-value') || '') + ' ' + item.textContent).toLowerCase();
        var match = !q || hay.indexOf(q) !== -1;
        item.classList.toggle('mos-hidden', !match);
        if (match) visible++;
      });
      g.classList.toggle('mos-hidden', visible === 0);
      any = any || visible > 0;
    });
    var empty = dialog.querySelector('[cmdk-empty]');
    if (empty) empty.classList.toggle('mos-hidden', any);
  }

  // ─────────────────────────────────────────────────────────── select engine
  var SELECT_ITEM = '<div role="option" aria-selected="false" data-state="unchecked" tabindex="-1" class="relative flex w-full cursor-default select-none items-center rounded-md py-1.5 pl-3 pr-8 text-sm text-foreground outline-none transition-colors data-[highlighted]:bg-surface-strong data-[disabled]:pointer-events-none data-[disabled]:opacity-50" data-radix-collection-item=""><span></span><span class="absolute right-2.5 flex size-3.5 items-center justify-center"></span></div>';

  function bindSelect(trigger, options, onChange) {
    if (!trigger) return;
    trigger.addEventListener('click', function (e) {
      var wrapper = frag('selectwrapper').firstElementChild;
      var listbox = wrapper.querySelector('[role="listbox"]');
      var current = trigger._value || '';
      options.forEach(function (opt) {
        var item = el(SELECT_ITEM);
        var label = opt.label, value = opt.value;
        item.querySelector('span').textContent = label;
        if (value === current) {
          item.setAttribute('aria-selected', 'true');
          item.setAttribute('data-state', 'checked');
          item.querySelector('.absolute').innerHTML = M.check;
        }
        item.addEventListener('click', function () {
          setSelectValue(trigger, value, label);
          if (onChange) onChange(value);
          closeTop();
        });
        listbox.appendChild(item);
      });
      openOverlay([wrapper], { dismissable: true, ev: e });
      wrapper.style.setProperty('--radix-select-trigger-width', trigger.offsetWidth + 'px');
      positionMenu(trigger, wrapper, 'bottom', 'start');
    });
  }
  function setSelectValue(trigger, value, label) {
    trigger._value = value;
    if (value) trigger.removeAttribute('data-placeholder'); else trigger.setAttribute('data-placeholder', '');
    var span = trigger.querySelector('span');
    if (span) span.textContent = value ? label : (trigger._placeholder || '');
  }
  function bindSelectById(id, options, onChange) {
    var trigger = document.getElementById(id);
    if (!trigger) return;
    trigger._placeholder = (trigger.querySelector('span') || {}).textContent || '';
    bindSelect(trigger, options, onChange);
  }

  // ─────────────────────────────────────────────────────────── segmented
  // Radix RadioGroup renders <button role="radio"> items inside labels.
  function syncSegmented(group, value) {
    if (!group) return;
    $$('[role="radio"]', group).forEach(function (btn) {
      var on = btn.getAttribute('value') === value;
      btn.setAttribute('aria-checked', String(on));
      btn.setAttribute('data-state', on ? 'checked' : 'unchecked');
    });
  }
  function bindSegmented(groupSel, onChange) {
    var group = $(groupSel);
    if (!group) return;
    group.addEventListener('click', function (e) {
      var radio = e.target.closest('[role="radio"]');
      if (!radio) {
        var label = e.target.closest('label');
        if (!label) return;
        radio = label.querySelector('[role="radio"]');
        if (!radio) return;
        e.preventDefault(); // stop label activation double-firing a synthetic click
      }
      var v = radio.getAttribute('value');
      syncSegmented(group, v);
      if (onChange) onChange(v);
    });
  }

  // ─────────────────────────────────────────────────────────── field errors
  function showFieldError(inputId, msg) {
    var input = document.getElementById(inputId);
    if (!input) return;
    var old = document.getElementById(inputId + '-error');
    if (!msg) {
      if (old) old.remove();
      input.removeAttribute('aria-invalid');
      return;
    }
    input.setAttribute('aria-invalid', 'true');
    if (old) { old.textContent = msg; return; }
    var p = el('<p id="' + inputId + '-error" role="alert" class="text-xs font-medium text-danger-600">' + esc(msg) + '</p>');
    var field = input.closest('.space-y-1\\.5') || input.parentElement;
    if (field) field.appendChild(p);
  }
  function clearOnInput(inputId, validate) {
    var input = document.getElementById(inputId);
    if (!input || !validate) return;
    input.addEventListener('input', function () {
      if (document.getElementById(inputId + '-error') && !validate(input.value)) showFieldError(inputId, null);
    });
    input.addEventListener('blur', function () {
      showFieldError(inputId, validate(input.value));
    });
  }

  // ─────────────────────────────────────────────────────────── buttons
  function setLoading(btn, on, loadingText) {
    if (!btn) return;
    if (on) {
      btn.dataset.label = btn.textContent;
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
      btn.innerHTML = M.loader + esc(loadingText || btn.dataset.label);
    } else {
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
      if (btn.dataset.label !== undefined) btn.textContent = btn.dataset.label;
    }
  }

  // ─────────────────────────────────────────────────────────── auth pages
  var AUTH_NOTICE_LINK = '<div class="mt-2 font-medium"><a href="/home" class="inline-flex items-center gap-1 text-info-700 underline underline-offset-4 transition-colors hover:text-info-600">Preview the workspace in the meantime<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-arrow-right size-3.5" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg></a></div>';

  function insertNotice(form, withLink) {
    if ($('[role="status"]', form)) return;
    var html = withLink ? M.notice.replace('<!--LINK-->', AUTH_NOTICE_LINK) : M.notice.replace('<!--LINK-->', '');
    form.insertBefore(el(html), form.firstChild);
  }

  function bindPasswordToggle(root) {
    var toggle = $('button[aria-label="Show password"], button[aria-label="Hide password"]', root || document);
    if (!toggle) return;
    var handler = function () {
      var input = toggle.parentElement.querySelector('input');
      var showing = toggle.getAttribute('aria-label') === 'Hide password';
      if (showing) {
        input.type = 'password';
        toggle.setAttribute('aria-label', 'Show password');
        toggle.setAttribute('aria-pressed', 'false');
        toggle.innerHTML = M.eye;
      } else {
        input.type = 'text';
        toggle.setAttribute('aria-label', 'Hide password');
        toggle.setAttribute('aria-pressed', 'true');
        toggle.innerHTML = M.eyeOff;
      }
    };
    toggle.addEventListener('click', handler);
  }

  function bindCheckbox(root) {
    var box = $('button[role="checkbox"]', root || document);
    if (!box) return;
    var wrap = box.closest('.flex.items-start') || box;
    var toggle = function () {
      var checked = box.getAttribute('aria-checked') === 'true';
      box.setAttribute('aria-checked', String(!checked));
      box.setAttribute('data-state', checked ? 'unchecked' : 'checked');
      var ind = box.querySelector('span');
      if (ind) {
        ind.setAttribute('data-state', checked ? 'unchecked' : 'checked');
        ind.innerHTML = checked ? '' : M.checkboxCheck.replace(/<span[^>]*>|<\/span>/g, '');
      }
    };
    box.addEventListener('click', toggle);
    var label = wrap.querySelector('label');
    if (label) label.addEventListener('click', function (e) { e.preventDefault(); toggle(); });
  }

  function bindAuth(variant, query) {
    var form = $('form');
    if (!form) return;
    bindPasswordToggle();
    bindCheckbox();

    if (variant === 'signin') {
      clearOnInput('sign-in-email', vEmail);
      clearOnInput('sign-in-password', vPassword);
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var email = document.getElementById('sign-in-email').value;
        var password = document.getElementById('sign-in-password').value;
        var e1 = vEmail(email), e2 = vPassword(password);
        showFieldError('sign-in-email', e1); showFieldError('sign-in-password', e2);
        if (e1 || e2) return;
        var btn = form.querySelector('button[type="submit"]');
        setLoading(btn, true, 'Signing in…');
        delay(650).then(function () {
          setLoading(btn, false);
          insertNotice(form, true);
        });
      });
    }
    if (variant === 'signup') {
      clearOnInput('sign-up-name', vName);
      clearOnInput('sign-up-email', vEmail);
      clearOnInput('sign-up-password', vPassword);
      // live password rules
      var pwInput = document.getElementById('sign-up-password');
      var rules = $$('form span.inline-flex', form);
      var ruleTexts = rules.map(function (r) { return r.textContent; });
      function paintRules() {
        var v = pwInput.value;
        var states = [v.length >= 8, /[a-zA-Z]/.test(v) && /[0-9]/.test(v)];
        rules.forEach(function (r, i) {
          if (i >= states.length) return;
          r.classList.toggle('text-success-700', !!states[i]);
          r.classList.toggle('text-subtle-foreground', !states[i]);
          r.innerHTML = (states[i]
            ? '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-check size-3" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>'
            : '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-circle size-3" aria-hidden="true"><circle cx="12" cy="12" r="10"/></svg>') + ruleTexts[i];
        });
      }
      if (pwInput) pwInput.addEventListener('input', paintRules);
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var name = document.getElementById('sign-up-name').value;
        var email = document.getElementById('sign-up-email').value;
        var password = pwInput.value;
        var e1 = vName(name), e2 = vEmail(email), e3 = vPassword(password);
        showFieldError('sign-up-name', e1); showFieldError('sign-up-email', e2); showFieldError('sign-up-password', e3);
        if (e1 || e2 || e3) return;
        var btn = form.querySelector('button[type="submit"]');
        setLoading(btn, true, 'Creating account…');
        delay(650).then(function () {
          setLoading(btn, false);
          insertNotice(form, false);
        });
      });
    }
    if (variant === 'forgot') {
      clearOnInput('forgot-password-email', vEmail);
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var email = document.getElementById('forgot-password-email').value;
        var e1 = vEmail(email);
        showFieldError('forgot-password-email', e1);
        if (e1) return;
        var btn = form.querySelector('button[type="submit"]');
        setLoading(btn, true, 'Sending link…');
        delay(650).then(function () {
          setLoading(btn, false);
          insertNotice(form, false);
        });
      });
    }
    if (variant === 'reset-valid') {
      clearOnInput('reset-password', vPassword);
      clearOnInput('reset-password-confirm', function (v) { return vMatch(document.getElementById('reset-password').value, v); });
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var p = document.getElementById('reset-password').value;
        var c = document.getElementById('reset-password-confirm').value;
        var e1 = vPassword(p), e2 = vMatch(p, c);
        showFieldError('reset-password', e1); showFieldError('reset-password-confirm', e2);
        if (e1 || e2) return;
        var btn = form.querySelector('button[type="submit"]');
        setLoading(btn, true, 'Updating password…');
        delay(650).then(function () {
          setLoading(btn, false);
          insertNotice(form, false);
        });
      });
    }
  }

  function bindVerify(query) {
    var ps = $$('p.leading-relaxed').filter(function (p) { return p.textContent.indexOf('We sent') !== -1; });
    var p = ps[0];
    var resend = $$('button').filter(function (b) { return b.textContent.indexOf('Resend') !== -1; })[0];
    var notice = null;
    if (p) {
      if (query.email) {
        p.innerHTML = 'We sent a verification link to <span class="font-medium text-foreground">' + esc(query.email) + '</span>. Click the link to activate your account — it\u2019s valid for 24 hours.';
      } else {
        p.textContent = 'We sent a verification link to your email address. Click the link to activate your account — it\u2019s valid for 24 hours.';
      }
    }
    if (resend) {
      resend.addEventListener('click', function () {
        setLoading(resend, true, 'Resending…');
        delay(650).then(function () {
          setLoading(resend, false);
          if (!notice) {
            notice = el(M.notice.replace('<!--LINK-->', '<div class="mt-2 font-medium"><a href="/sign-in" class="text-info-700 underline underline-offset-4 transition-colors hover:text-info-600">Back to sign in</a></div>'));
            p.replaceWith(notice);
          }
        });
      });
    }
  }

  // ─────────────────────────────────────────────────────────── onboarding
  var initialDraft = { step: 0, name: '', email: '', role: '', timezone: '', orgMode: 'create', orgName: '', joinCode: '', timeFormat: '12h', weekStart: 'monday' };
  var draft = store.get(K.draft, null);
  var resumed = draft != null;
  if (!draft) draft = JSON.parse(JSON.stringify(initialDraft));

  function saveDraft() { store.set(K.draft, draft); }

  function renderOnboarding() {
    var step = Math.min(Math.max(draft.step, 0), 5);
    draft.step = step;
    $('#mos-app').innerHTML = '';
    $('#mos-app').appendChild(frag('onb-' + step));

    if (resumed && !renderOnboarding._noted) {
      renderOnboarding._noted = true;
      var anchor = $('#mos-app .text-xs.font-medium');
      if (anchor && anchor.parentElement) {
        anchor.parentElement.appendChild(el('<p class="text-xs text-subtle-foreground">Resumed from your last visit</p>'));
      }
    }

    // restore values
    var name = document.getElementById('onboarding-name');
    if (name) name.value = draft.name;
    var email = document.getElementById('onboarding-email');
    if (email) email.value = draft.email;
    var org = document.getElementById('onboarding-org-name');
    if (org) org.value = draft.orgName;
    var code = document.getElementById('onboarding-join-code');
    if (code) code.value = draft.joinCode;

    // timezone auto-detect on profile step
    if (step === 1 && !draft.timezone) {
      try {
        var detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (TIMEZONES.indexOf(detected) !== -1) { draft.timezone = detected; saveDraft(); }
      } catch (e) {}
    }

    syncSegmented($('[aria-label="Organization mode"]'), draft.orgMode);
    syncSegmented($('[aria-label="Time format"]'), draft.timeFormat);
    syncSegmented($('[aria-label="Start of week"]'), draft.weekStart);

    var roleTrigger = document.getElementById('onboarding-role');
    if (roleTrigger) {
      roleTrigger._placeholder = (roleTrigger.querySelector('span') || {}).textContent || '';
      setSelectValue(roleTrigger, draft.role, draft.role);
      bindSelect(roleTrigger, ROLES.map(function (r) { return { value: r, label: r }; }), function (v) { draft.role = v; saveDraft(); });
    }
    var tzTrigger = document.getElementById('onboarding-timezone');
    if (tzTrigger) {
      tzTrigger._placeholder = (tzTrigger.querySelector('span') || {}).textContent || '';
      setSelectValue(tzTrigger, draft.timezone, tzLabel(draft.timezone));
      bindSelect(tzTrigger, TIMEZONES.map(function (z) { return { value: z, label: tzLabel(z) }; }), function (v) { draft.timezone = v; saveDraft(); });
    }

    // input patches
    if (name) name.addEventListener('input', function () { draft.name = name.value; saveDraft(); });
    if (email) email.addEventListener('input', function () { draft.email = email.value; saveDraft(); });
    if (org) org.addEventListener('input', function () { draft.orgName = org.value; saveDraft(); });
    if (code) code.addEventListener('input', function () { draft.joinCode = code.value.toUpperCase(); code.value = draft.joinCode; saveDraft(); });

    bindSegmented('[aria-label="Organization mode"]', function (v) { draft.orgMode = v; saveDraft(); renderOnboarding(); });
    bindSegmented('[aria-label="Time format"]', function (v) { draft.timeFormat = v; saveDraft(); });
    bindSegmented('[aria-label="Start of week"]', function (v) { draft.weekStart = v; saveDraft(); });

    clearOnInput('onboarding-name', vName);
    clearOnInput('onboarding-email', function (v) { return v.trim() ? vEmail(v) : null; });
    clearOnInput('onboarding-org-name', vOrgName);
    clearOnInput('onboarding-join-code', vJoinCode);

    // progress buttons — go back to completed steps
    $$('main button[class*="h-1.5"]').forEach(function (b) {
      b.addEventListener('click', function () {
        var m = /Step (\d+) of 6/.exec(b.getAttribute('aria-label') || '');
        if (m) {
          var n = parseInt(m[1], 10) - 1;
          if (n < draft.step) { draft.step = n; saveDraft(); renderOnboarding(); }
        }
      });
    });

    // footer buttons
    var back = $('main .mt-5 button:not(.bg-brand-600)');
    if (back && back.textContent.trim() === 'Back') {
      back.addEventListener('click', function () { draft.step = Math.max(0, draft.step - 1); saveDraft(); renderOnboarding(); });
    }
    var next = $('main .mt-5 button.bg-brand-600');
    if (next) next.addEventListener('click', handleOnboardingContinue);
  }

  function handleOnboardingContinue() {
    var step = draft.step;
    var failed = false;
    if (step === 1) {
      var e1 = vName(draft.name);
      var e2 = draft.email.trim() ? vEmail(draft.email) : null;
      showFieldError('onboarding-name', e1); showFieldError('onboarding-email', e2);
      failed = !!(e1 || e2);
    }
    if (step === 2) {
      if (draft.orgMode === 'create') {
        var e = vOrgName(draft.orgName);
        showFieldError('onboarding-org-name', e);
        showFieldError('onboarding-join-code', null);
        failed = !!e;
      } else {
        var ej = vJoinCode(draft.joinCode);
        showFieldError('onboarding-join-code', ej);
        showFieldError('onboarding-org-name', null);
        failed = !!ej;
      }
    }
    if (failed) return;
    if (step < 5) {
      draft.step = step + 1;
      saveDraft();
      renderOnboarding();
    } else {
      finishOnboarding();
    }
  }

  function finishOnboarding() {
    var btn = $('main .mt-5 button.bg-brand-600');
    setLoading(btn, true, 'Enter the workspace');
    delay(250).then(function () {
      prefs.profile = { name: draft.name.trim(), email: draft.email.trim(), role: draft.role, timezone: draft.timezone };
      prefs.workspace = draft.orgMode === 'create'
        ? { name: draft.orgName.trim(), kind: 'organization', type: '' }
        : { name: 'Team workspace', kind: 'organization', type: '' };
      prefs.timeFormat = draft.timeFormat;
      prefs.weekStart = draft.weekStart;
      savePrefs();
      store.remove(K.draft);
      draft = JSON.parse(JSON.stringify(initialDraft));
      resumed = false;
      renderOnboarding._noted = false;
      toast({ title: 'Welcome to MeetingOS', description: 'Your setup is saved on this device and applied to the workspace.', variant: 'success' });
      navigate('/home');
    });
  }

  // ─────────────────────────────────────────────────────────── module pages
  function bindMain(mainId, path, query) {
    if (mainId === 'home' || mainId === 'home-collapsed') bindHome();
    if (mainId.indexOf('inbox') === 0) bindInbox(mainId);
    if (mainId === 'calendar') bindCalendar();
    if (mainId.indexOf('meetings') === 0) bindMeetings(mainId);
    if (mainId === 'workspace' || mainId.indexOf('ws-') === 0) bindWorkspace(mainId);
    if (mainId === 'memory') bindMemory();
    if (mainId === 'people') bindPeople();
    if (mainId.indexOf('settings') === 0) bindSettings(mainId);
  }

  function bindHome() {
    var h1 = $('main h1');
    if (h1) {
      var hour = new Date().getHours();
      var greeting = hour < 5 ? 'Working late' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
      var first = prefs.profile.name.trim().split(/\s+/)[0] || '';
      h1.textContent = greeting + (first ? ', ' + first : '');
      var p = h1.nextElementSibling;
      if (p && p.tagName === 'P') {
        var d = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
        p.textContent = d + ' — your day assembles here as modules come online.';
      }
    }
  }

  function bindInbox(mainId) {
    bindSegmented('[aria-label="Inbox scope"]', function (v) {
      var map = { all: 'inbox', email: 'inbox-email', chat: 'inbox-chat' };
      swapMain(map[v] || 'inbox');
    });
    var refresh = $$('main button').filter(function (b) { return b.textContent.indexOf('Refresh') !== -1; })[0];
    if (refresh) {
      refresh.addEventListener('click', function () {
        setLoading(refresh, true, 'Refresh');
        delay(800).then(function () {
          setLoading(refresh, false);
          toast({ title: 'No new messages', description: 'Inbox sync starts the moment your connected accounts go live.', variant: 'info' });
        });
      });
    }
  }

  function swapMain(templateId) {
    var main = $('main#main-content');
    main.replaceChildren(frag(templateId));
    bindMain(templateId, currentPath, {});
  }

  function bindMeetings(mainId) {
    bindSegmented('[aria-label="Meetings scope"]', function (v) {
      var map = { upcoming: 'meetings', past: 'meetings-past', recordings: 'meetings-recordings' };
      swapMain(map[v] || 'meetings');
    });
  }

  function bindCalendar() {
    calCursor = new Date();
    renderCalendarGrid();
    var prev = $('button[aria-label="Previous month"]');
    var next = $('button[aria-label="Next month"]');
    var today = $$('main button').filter(function (b) { return b.textContent.trim() === 'Today'; })[0];
    var newEvent = $$('main button').filter(function (b) { return b.textContent.indexOf('New event') !== -1; })[0];
    if (prev) prev.addEventListener('click', function () { calCursor = new Date(calCursor.getFullYear(), calCursor.getMonth() - 1, 1); renderCalendarGrid(); });
    if (next) next.addEventListener('click', function () { calCursor = new Date(calCursor.getFullYear(), calCursor.getMonth() + 1, 1); renderCalendarGrid(); });
    if (today) today.addEventListener('click', function () { calCursor = new Date(); renderCalendarGrid(); });
    if (newEvent) newEvent.addEventListener('click', function () {
      toast({ title: 'Event creation arrives with the Calendar module', description: "The month view you're seeing is the designed shell for what's next.", variant: 'info' });
    });
  }
  function renderCalendarGrid() {
    var grid = $('main .grid.grid-cols-7');
    var label = $('main p[aria-live="polite"]');
    if (!grid) return;
    var ws = prefs.weekStart === 'sunday' ? 0 : 1;
    var names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    var labels = ws === 1 ? names.slice(1).concat(names[0]) : names;
    var today = new Date(); today.setHours(0, 0, 0, 0);
    var first = new Date(calCursor.getFullYear(), calCursor.getMonth(), 1);
    var shift = (first.getDay() - ws + 7) % 7;
    var start = new Date(first); start.setDate(first.getDate() - shift);
    var html = labels.map(function (l) {
      return '<div class="pb-1 text-center text-xs font-semibold uppercase tracking-wider text-subtle-foreground"><span aria-hidden="true">' + l + '</span></div>';
    }).join('');
    for (var i = 0; i < 42; i++) {
      var d = new Date(start); d.setDate(start.getDate() + i);
      var inMonth = d.getMonth() === calCursor.getMonth();
      var isToday = d.getTime() === today.getTime();
      html += '<div class="min-h-20 rounded-lg border p-1.5 sm:min-h-28 sm:p-2 ' +
        (inMonth ? 'bg-background' : 'bg-surface/40') + (isToday ? ' border-brand-400 bg-brand-50/50' : '') + '">' +
        '<span class="inline-flex size-6 items-center justify-center rounded-md text-xs font-medium ' +
        (isToday ? 'bg-brand-600 font-semibold text-white' : inMonth ? 'text-foreground' : 'text-subtle-foreground/50') + '">' +
        d.getDate() + '</span></div>';
    }
    grid.innerHTML = html;
    if (label) label.textContent = calCursor.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }

  function bindWorkspace(mainId) {
    wsState = { micOn: true, cameraOn: true, notes: wsState.notes || '' };
    bindWorkspacePanel();
    // tabs
    $$('main [role="tab"]').forEach(function (tab) {
      tab.addEventListener('click', function () {
        var value = tab.getAttribute('value') || tab.dataset.value || tab.textContent.trim().toLowerCase();
        var map = { chat: 'ws-chat', participants: 'workspace', notes: 'ws-notes', transcript: 'ws-transcript' };
        var src = map[value] || 'workspace';
        var panel = $('main [class*="lg:w-88"]');
        var newPanel = T(src).content.querySelector('[class*="lg:w-88"]');
        if (panel && newPanel) panel.innerHTML = newPanel.innerHTML;
        $$('main [role="tab"]').forEach(function (t2) {
          var on = t2 === tab;
          t2.setAttribute('data-state', on ? 'active' : 'inactive');
          t2.setAttribute('aria-selected', String(on));
        });
        bindWorkspacePanel();
      });
    });
    // mic / camera
    var micBtn = $('button[aria-label="Mute microphone"], button[aria-label="Unmute microphone"]');
    if (micBtn) {
      micBtn.addEventListener('click', function () {
        wsState.micOn = !wsState.micOn;
        micBtn.setAttribute('aria-label', wsState.micOn ? 'Mute microphone' : 'Unmute microphone');
        micBtn.setAttribute('aria-pressed', String(!wsState.micOn));
        swapControlBtn(micBtn, wsState.micOn, M.mic, M.micOff);
      });
    }
    var camBtn = $('button[aria-label="Turn camera off"], button[aria-label="Turn camera on"]');
    if (camBtn) {
      camBtn.addEventListener('click', function () {
        wsState.cameraOn = !wsState.cameraOn;
        camBtn.setAttribute('aria-label', wsState.cameraOn ? 'Turn camera off' : 'Turn camera on');
        camBtn.setAttribute('aria-pressed', String(!wsState.cameraOn));
        swapControlBtn(camBtn, wsState.cameraOn, M.video, M.videoOff);
        var tile = $('main .aspect-video');
        if (tile) tile.innerHTML = wsState.cameraOn ? M.tileOn : M.tileOff;
      });
    }
    var soonBtns = { 'Share screen': 'Screen share', 'Toggle captions': 'Captions', 'Raise hand': 'Raise hand' };
    $$('main button').forEach(function (b) {
      var label = b.getAttribute('aria-label');
      if (label && soonBtns[label]) {
        b.addEventListener('click', function () {
          toast({ title: soonBtns[label] + ' arrives with the Meetings module', description: 'This preview shows the workspace design — the video engine ships next.', variant: 'info' });
        });
      }
    });
    // leave dialog
    var leave = $$('main button').filter(function (b) { return b.textContent.trim() === 'Leave'; })[0];
    if (leave) {
      leave.addEventListener('click', function () {
        openDialogFromTemplate('leave');
        var top = overlayStack[overlayStack.length - 1];
        var confirmBtn = $$('button', top.wrap).filter(function (b) { return b.textContent.indexOf('Leave meeting') !== -1; })[0];
        if (confirmBtn) confirmBtn.addEventListener('click', function () { closeTop(); navigate('/meetings'); });
        $$('button', top.wrap).forEach(function (b) {
          if (b !== confirmBtn && b.getAttribute('aria-label') !== 'Leave meeting') {
            var txt = b.textContent.trim();
            if (txt === 'Cancel' || b.getAttribute('aria-label') === 'Close') b.addEventListener('click', closeTop);
          }
        });
      });
    }
  }
  function bindWorkspacePanel() {
    var notesArea = $('textarea[aria-label="Shared meeting notes"]');
    if (notesArea) {
      notesArea.value = wsState.notes;
      updateNotesCount();
      notesArea.addEventListener('input', function () { wsState.notes = notesArea.value; updateNotesCount(); });
    }
  }
  function swapControlBtn(btn, on, onIcon, offIcon) {
    ['bg-white/10', 'text-inverse-foreground', 'hover:bg-white/20'].forEach(function (c) { btn.classList.toggle(c, on); });
    ['bg-danger-600', 'text-white', 'hover:bg-danger-700'].forEach(function (c) { btn.classList.toggle(c, !on); });
    btn.innerHTML = on ? onIcon : offIcon;
  }
  function updateNotesCount() {
    var notesArea = $('textarea[aria-label="Shared meeting notes"]');
    if (!notesArea) return;
    var p = notesArea.parentElement.querySelector('p');
    if (p) {
      var n = notesArea.value.length;
      p.textContent = n + ' character' + (n === 1 ? '' : 's') + ' — stored in this browser session only.';
    }
  }

  function bindMemory() {
    var input = $('input[aria-label="Search memory"]');
    if (!input) return;
    input.addEventListener('input', function () {
      var q = input.value.trim();
      var title = $('main .text-sm.font-semibold');
      var desc = $('main .mt-1.max-w-sm');
      if (title) title.textContent = q ? 'No matches for \u201C' + q + '\u201D' : 'Memory is empty — for now';
      if (desc) desc.textContent = q
        ? 'Nothing has been stored in memory yet — recaps, decisions, and commitments arrive with the Meetings and Inbox modules.'
        : 'Once you meet, every recap, decision, and commitment lands here automatically: searchable, and carried into your next conversation.';
    });
  }
  function bindPeople() {
    var input = $('input[aria-label="Search people"]');
    if (input) {
      input.addEventListener('input', function () {
        var q = input.value.trim();
        var title = $('main .text-sm.font-semibold');
        var desc = $('main .mt-1.max-w-sm');
        if (title) title.textContent = q ? 'No one matching \u201C' + q + '\u201D' : 'No contacts yet';
        if (desc) desc.textContent = q
          ? 'Your workspace is still empty — people join as you invite teammates and meet.'
          : 'People appear as you invite teammates and meet — each with history, open threads, and suggested next steps.';
      });
    }
    var imp = $$('main button').filter(function (b) { return b.textContent.indexOf('Import contacts') !== -1; })[0];
    if (imp) {
      imp.addEventListener('click', function () {
        toast({ title: 'Importing contacts arrives with the integrations phase', description: 'Connected Gmail, Outlook, and Slack accounts will seed your people list.', variant: 'info' });
      });
    }
  }

  // ─────────────────────────────────────────────────────────── settings
  function bindSettings(mainId) {
    if (mainId === 'settings-profile') {
      var name = document.getElementById('settings-profile-name');
      var email = document.getElementById('settings-profile-email');
      if (name) name.value = prefs.profile.name;
      if (email) email.value = prefs.profile.email;
      bindSelectById('settings-profile-role', ROLES.map(function (r) { return { value: r, label: r }; }), null);
      bindSelectById('settings-profile-timezone', TIMEZONES.map(function (z) { return { value: z, label: tzLabel(z) }; }), null);
      var roleT = document.getElementById('settings-profile-role');
      var tzT = document.getElementById('settings-profile-timezone');
      if (roleT) { roleT._placeholder = (roleT.querySelector('span') || {}).textContent || ''; setSelectValue(roleT, prefs.profile.role, prefs.profile.role); }
      if (tzT) { tzT._placeholder = (tzT.querySelector('span') || {}).textContent || ''; setSelectValue(tzT, prefs.profile.timezone, tzLabel(prefs.profile.timezone)); }
      clearOnInput('settings-profile-name', vName);
      clearOnInput('settings-profile-email', function (v) { return v.trim() ? vEmail(v) : null; });
      var save = $$('main button').filter(function (b) { return b.textContent.indexOf('Save profile') !== -1; })[0];
      if (save) {
        save.addEventListener('click', function () {
          var e1 = vName(name ? name.value : '');
          var e2 = email && email.value.trim() ? vEmail(email.value) : null;
          showFieldError('settings-profile-name', e1);
          showFieldError('settings-profile-email', e2);
          if (e1 || e2) return;
          prefs.profile.name = name.value.trim();
          prefs.profile.email = email.value.trim();
          prefs.profile.role = roleT ? (roleT._value || '') : '';
          prefs.profile.timezone = tzT ? (tzT._value || '') : '';
          savePrefs();
          personalize();
          toast({ title: 'Profile saved', description: 'Saved on this device — it syncs to your account once the backend ships.', variant: 'success' });
        });
      }
    }
    if (mainId === 'settings-appearance') {
      syncSegmented($('[aria-label="Time format"]'), prefs.timeFormat);
      syncSegmented($('[aria-label="Start of week"]'), prefs.weekStart);
      bindSegmented('[aria-label="Time format"]', function (v) { prefs.timeFormat = v; savePrefs(); });
      bindSegmented('[aria-label="Start of week"]', function (v) { prefs.weekStart = v; savePrefs(); });
    }
    if (mainId === 'settings-notifications') {
      var stored = store.get(K.notif, { meetingInvites: true, mentions: true, followUpReminders: true, weeklyDigest: false });
      $$('button[role="switch"]').forEach(function (sw) {
        var id = sw.id || '';
        var key = id.replace('notification-', '');
        if (stored[key] !== undefined) {
          sw.setAttribute('aria-checked', String(!!stored[key]));
          sw.setAttribute('data-state', stored[key] ? 'checked' : 'unchecked');
        }
        sw.addEventListener('click', function () {
          var on = sw.getAttribute('aria-checked') === 'true';
          sw.setAttribute('aria-checked', String(!on));
          sw.setAttribute('data-state', !on ? 'checked' : 'unchecked');
          stored[key] = !on;
          store.set(K.notif, stored);
        });
      });
    }
    if (mainId === 'settings-organization') {
      var orgName = document.getElementById('settings-org-name');
      if (orgName) orgName.value = prefs.workspace.kind === 'organization' ? prefs.workspace.name : '';
      bindSelectById('settings-org-type', ORG_TYPES.map(function (t) { return { value: t, label: t }; }), null);
      var typeT = document.getElementById('settings-org-type');
      if (typeT) { typeT._placeholder = (typeT.querySelector('span') || {}).textContent || ''; setSelectValue(typeT, prefs.workspace.type, prefs.workspace.type); }
      clearOnInput('settings-org-name', vOrgName);
      var saveOrg = $$('main button').filter(function (b) { return b.textContent.indexOf('Save organization') !== -1; })[0];
      if (saveOrg) {
        saveOrg.addEventListener('click', function () {
          var e = vOrgName(orgName ? orgName.value : '');
          showFieldError('settings-org-name', e);
          if (e) return;
          prefs.workspace = { name: (orgName.value || '').trim(), kind: 'organization', type: typeT ? (typeT._value || '') : '' };
          savePrefs();
          personalize();
          toast({ title: 'Organization saved', description: 'Saved on this device — it syncs to your account once the backend ships.', variant: 'success' });
        });
      }
    }
    if (mainId === 'settings-members') {
      var invite = $$('main button').filter(function (b) { return b.textContent.indexOf('Invite member') !== -1; })[0];
      if (invite) {
        invite.addEventListener('click', function () {
          openDialogFromTemplate('invite');
          var top = overlayStack[overlayStack.length - 1];
          var form = top.wrap.querySelector('form');
          var cancel = $$('button', top.wrap).filter(function (b) { return b.textContent.trim() === 'Cancel'; })[0];
          if (cancel) cancel.addEventListener('click', closeTop);
          if (form) {
            form.addEventListener('submit', function (e) {
              e.preventDefault();
              var input = document.getElementById('invite-email');
              var err = vEmail(input ? input.value : '');
              showFieldError('invite-email', err);
              if (err) return;
              var send = form.querySelector('button[type="submit"]');
              setLoading(send, true, 'Sending…');
              delay(600).then(function () {
                closeTop();
                toast({ title: 'Invite noted for this device', description: 'Invitations deliver the moment the organization module ships.', variant: 'info' });
              });
            });
          }
        });
      }
    }
    if (mainId === 'settings-security') {
      var changePw = $$('main button').filter(function (b) { return b.textContent.indexOf('Change password') !== -1; })[0];
      if (changePw) {
        changePw.addEventListener('click', function () {
          toast({ title: 'Password changes arrive with accounts', description: 'The full authentication backend — passwords, sessions, and 2FA — ships after this foundation phase.', variant: 'info' });
        });
      }
    }
  }

  // ─────────────────────────────────────────────────────────── landing
  var faqClosed = null;
  function cacheFaqClosed() {
    if (!faqClosed) faqClosed = $$('#faq div.border-b', T('landing').content).map(function (it) { return it.outerHTML; });
  }
  function toggleFaq(btn) {
    cacheFaqClosed();
    var items = $$('#faq div.border-b');
    var item = btn.closest('div.border-b');
    var idx = items.indexOf(item);
    if (idx === -1) return;
    if (item.getAttribute('data-state') === 'open') {
      item.replaceWith(el(faqClosed[idx] || item.outerHTML));
    } else {
      items.forEach(function (other, j) {
        if (other !== item && other.getAttribute('data-state') === 'open') {
          other.replaceWith(el(faqClosed[j] || other.outerHTML));
        }
      });
      var open = frag('faq-item-' + idx).firstElementChild;
      if (open) item.replaceWith(open);
    }
  }

  function bindLanding() {
    // FAQ runs via event delegation (see the global click handler)
    var header = $('#mos-app header');
    if (header) {
      var apply = function () {
        var on = window.scrollY > 8;
        header.classList.toggle('border-transparent', !on);
        header.classList.toggle('bg-background', !on);
        header.classList.toggle('bg-background/85', on);
        header.classList.toggle('shadow-xs', on);
        header.classList.toggle('backdrop-blur-md', on);
      };
      apply();
      window.onscroll = apply;
    }
    // mobile menu
    var menuBtn = $('button[aria-label="Open menu"]');
    if (menuBtn) {
      menuBtn.addEventListener('click', function () {
        openDialogFromTemplate('marketingmenu');
        bindDrawerNav();
      });
    }
  }

  // ─────────────────────────────────────────────────────────── global wiring
  document.addEventListener('click', function (e) {
    // FAQ accordion (landing) — delegated so replaced items never need rebinding
    var faqBtn = e.target.closest('#faq h3 button');
    if (faqBtn) { toggleFaq(faqBtn); return; }
    var a = e.target.closest('a');
    if (a) {
      var href = a.getAttribute('href') || '';
      if (href.indexOf('/') === 0) {
        e.preventDefault();
        navigate(href);
        return;
      }
      if (href.charAt(0) === '#' && href.length > 1) {
        var target = document.getElementById(href.slice(1));
        if (target) { e.preventDefault(); target.scrollIntoView({ behavior: 'smooth' }); }
      }
      return;
    }
    // outside click closes dismissable menus — unless it's the same click that opened it
    if (overlayStack.length) {
      var top = overlayStack[overlayStack.length - 1];
      if (top.dismissable && top.ev !== e && !top.wrap.contains(e.target)) closeTop();
    }
  });

  document.addEventListener('keydown', function (e) {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      if (!isAppRoute(currentPath)) return;
      e.preventDefault();
      if (paletteOpen) closeTop(); else openPalette();
    }
    if (e.key === 'Escape' && overlayStack.length) {
      e.preventDefault();
      closeTop();
    }
  });

  window.addEventListener('hashchange', render);
  window.matchMedia('(min-width: 768px) and (max-width: 1023px)').addEventListener('change', function () {
    if (isAppRoute(currentPath)) { applySidebarState(); markActiveNav(currentPath); personalize(); bindShellAside(); }
  });

  // boot
  initToasts();
  if (!location.hash) { location.hash = '#/'; render(); }
  else render();
})();
