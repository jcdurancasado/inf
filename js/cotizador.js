/**
 * JCDURANCASADO · Cotizador de Servicios
 * v4 — 13 servicios + garantía con % + validez admin + targeticas
 * Mantiene intacta la lógica de:
 *   · OTP por WhatsApp + clave admin
 *   · Firebase Auth (login admin)
 *   · Sello, QR, código de verificación, PDF, email
 *   · Registro en Firestore + localStorage
 *   · Badge admin/cliente + timeout 30 min
 */
'use strict';

const QuoteWizard = {
  currentStep: 1,
  maxStep: 4,
  service: null,
  values: {},
  extras: {},
  reparacion: null,
  facturaUnlocked: false,
  cotizacionUnlocked: false,

  // Estado nuevo: garantía y validez para TODOS los servicios
  garantiaSeleccionada: 0,
  garantiaElegida: false,
  diasValidez: 15,
  cantidadTargeticas: 12,

  documento: {
    tipoDoc: 'cotizacion',
    estado: 'pagada',
    cliente: { nombre: '', cedula: '', telefono: '', email: '', direccion: '' },
    observaciones: '',
    numero: '',
    fechaEmision: '',
    codigoVC: '',
    timestamp: 0
  },

  // Estado para el servicio de accesorios
  accesorios: {},
  accesoriosCatActiva: 'all',

  // ============================================
  // CONFIGURACIÓN (cargada desde SOPORTE_CONFIG)
  // ============================================
  services: {},
  categories: {
    soporte:    { label: 'SOPORTE & REPARACIÓN', icon: 'fa-screwdriver-wrench' },
    formacion:  { label: 'FORMACIÓN',            icon: 'fa-chalkboard-user' },
    desarrollo: { label: 'DESARROLLO',           icon: 'fa-laptop-code' },
    redes:      { label: 'REDES',                icon: 'fa-network-wired' },
    seguridad:  { label: 'SEGURIDAD',            icon: 'fa-shield-halved' },
    cloud:      { label: 'CLOUD & CCTV',         icon: 'fa-cloud' }
  },
  extrasDef: {},

  els: {},

  // ============================================
  // GETTERS dinámicos
  // ============================================
  get RATE_DOP() {
    return (window.SOPORTE_CONFIG && window.SOPORTE_CONFIG.rateDop) || 60;
  },
  get garantiaTramos() {
    return (window.SOPORTE_CONFIG && window.SOPORTE_CONFIG.garantiaTramos) || [
      { dias: 0,   label: 'Sin garantía', pct: 0    },
      { dias: 15,  label: '15 días',      pct: 0.03 },
      { dias: 30,  label: '30 días',      pct: 0.06 },
      { dias: 60,  label: '60 días',      pct: 0.10 },
      { dias: 90,  label: '90 días',      pct: 0.15 },
      { dias: 180, label: '6 meses',      pct: 0.22 },
      { dias: 365, label: '1 año',        pct: 0.35 }
    ];
  },

  // ============================================
  // INIT
  // ============================================
  init() {
    // Cargar servicios y extras desde config
    if (window.SOPORTE_CONFIG && window.SOPORTE_CONFIG.serviciosCotizador) {
      this.services = window.SOPORTE_CONFIG.serviciosCotizador;
    }
    if (window.SOPORTE_CONFIG && window.SOPORTE_CONFIG.extrasDef) {
      this.extrasDef = window.SOPORTE_CONFIG.extrasDef;
    }
    // Validez por defecto desde config
    if (window.SOPORTE_CONFIG && window.SOPORTE_CONFIG.documentos) {
      this.diasValidez = window.SOPORTE_CONFIG.documentos.cotizacionValidezDias || 15;
    }

    const wizard = document.getElementById('quoteWizard');

    // SIEMPRE arrancar bloqueado
    this.facturaUnlocked = false;
    this.cotizacionUnlocked = false;
    this._tipoAcceso = null;
    this._expiraEn = null;
    this._loggedInHere = false;

    // ✅ SIN listener automático — aislamiento por sessionStorage
    const selfInit = this;
    let cotizadorAdminLocal = false;
    try { cotizadorAdminLocal = sessionStorage.getItem('jcdc_admin_cotizador') === '1'; } catch (e) {}
    if (cotizadorAdminLocal) {
      this.facturaUnlocked = true;
      this._tipoAcceso = 'admin';
      this._loggedInHere = true;
      setTimeout(function () { selfInit._activarModoAdmin(); }, 200);
    }

    if (!wizard) return;

    this.els = {
      wizard: wizard,
      steps: document.querySelectorAll('.quote-step'),
      progressBar: document.getElementById('quoteProgressBar'),
      panels: document.querySelectorAll('.quote-panel'),
      fields: document.getElementById('quoteFields'),
      scopeTitle: document.getElementById('quoteScopeTitle'),
      summary: document.getElementById('quoteSummary'),
      back: document.getElementById('quoteBack'),
      next: document.getElementById('quoteNext'),
      restart: document.getElementById('quoteRestart'),
      servicesHost: document.getElementById('quoteServicesHost')
    };

    const self = this;

    this._svcInjectStyles();

    // Generar los 13 servicios (si hay host en el HTML)
    this.renderServicesHost();

    // Extras (los existentes en HTML)
    document.querySelectorAll('[data-extra]').forEach(function (opt) {
      opt.addEventListener('click', function (e) {
        e.preventDefault();
        const input = opt.querySelector('input');
        if (!input) return;
        input.checked = !input.checked;
        opt.classList.toggle('checked', input.checked);
        self.extras[opt.dataset.extra] = input.checked;
        self._updateExtrasTotal();
      });
    });

    // ✅ NUEVO: bloque de TOTAL ESTIMADO en el panel de extras (Paso 3)
    const extrasPanel = document.querySelector('.quote-panel[data-panel="3"]');
    if (extrasPanel && !extrasPanel.querySelector('#extrasTotal')) {
      const totalDiv = document.createElement('div');
      totalDiv.className = 'rep-total';
      totalDiv.id = 'extrasTotal';
      totalDiv.innerHTML = '<span class="rep-total__label">TOTAL ESTIMADO:</span>' +
                           '<span class="rep-total__value" id="extrasTotalValue">RD$0</span>';
      extrasPanel.appendChild(totalDiv);
    }

    this.els.back.addEventListener('click', function () { self.prev(); });
    this.els.next.addEventListener('click', function () { self.next(); });
    this.els.restart.addEventListener('click', function () { self.restart(); });

    const dlBtn = document.getElementById('quoteDownload');
    if (dlBtn) dlBtn.addEventListener('click', function () { self.downloadPDF(); });

    const signedBtn = document.getElementById('quoteRequestSigned');
    if (signedBtn) signedBtn.addEventListener('click', function () { self.requestSigned(); });

    const signedWABtn = document.getElementById('quoteRequestSignedWA');
    if (signedWABtn) signedWABtn.addEventListener('click', function () { self.requestSignedWA(); });

    this.renderStepIndicator();
    this.updateNextBtn();
  },

  // ============================================
  // RENDER · Servicios del Paso 1 (13 por categoría)
  // ============================================
  renderServicesHost() {
    let host = (this.els && this.els.servicesHost) || document.querySelector('.quote-options--services');
    if (host && !this.els.servicesHost) {
      this.els.servicesHost = host;
      if (!host.id) host.id = 'quoteServicesHost';
    }
    if (!host) {
      console.warn('[JCDC] No se encontró contenedor de servicios.');
      return;
    }

    host.innerHTML = '';
    const filtersHost = document.getElementById('quoteServicesFilters');

    const self = this;
    const cats = this.categories;
    const svcs = this.services;

    if (filtersHost) {
      let chipsHtml = '';
      chipsHtml += '<button type="button" class="quote-services-filters__chip active" data-filter="all">';
      chipsHtml += '  <i class="fa-solid fa-layer-group"></i><span>Todos</span>';
      chipsHtml += '</button>';
      Object.keys(cats).forEach(function (catId) {
        chipsHtml += '<button type="button" class="quote-services-filters__chip" data-filter="' + catId + '">';
        chipsHtml += '  <i class="fa-solid ' + cats[catId].icon + '"></i><span>' + cats[catId].label + '</span>';
        chipsHtml += '</button>';
      });
      filtersHost.innerHTML = chipsHtml;

            const searchInput = document.getElementById('quoteServiceSearch');
      const countEl = document.getElementById('quoteServiceCount');
      let activeFilter = 'all';

      function aplicarFiltroYBusqueda() {
        const q = ((searchInput && searchInput.value) || '').trim().toLowerCase();
        let visibles = 0;

        host.querySelectorAll('.svc-card[data-service]').forEach(function (card) {
          const cat = card.dataset.category || 'otros';
          const texto = (card.textContent || '').toLowerCase();
          const matchCat = (activeFilter === 'all') || (cat === activeFilter);
          const matchTxt = !q || texto.indexOf(q) !== -1;
          const show = matchCat && matchTxt;
          card.dataset.hidden = show ? 'false' : 'true';
          if (show) visibles++;

          if (!show && card.classList.contains('checked')) {
            card.classList.remove('checked');
            const inp = card.querySelector('input');
            if (inp) inp.checked = false;
            if (self.service === card.dataset.service) {
              self.service = null;
              self.values = {};
              self._aplicarFiltrosExtras(null);
              self.updateNextBtn();
            }
          }
        });

        let emptyEl = host.querySelector('.svc-empty-state');
        if (visibles === 0) {
          if (!emptyEl) {
            emptyEl = document.createElement('div');
            emptyEl.className = 'svc-empty-state';
            emptyEl.textContent = 'No hay servicios que coincidan con tu búsqueda.';
            host.appendChild(emptyEl);
          }
        } else if (emptyEl) {
          emptyEl.remove();
        }

        if (countEl) {
          countEl.textContent = visibles + (visibles === 1 ? ' servicio' : ' servicios');
        }
      }

      filtersHost.querySelectorAll('.quote-services-filters__chip').forEach(function (chip) {
        chip.addEventListener('click', function () {
          filtersHost.querySelectorAll('.quote-services-filters__chip').forEach(function (c) {
            c.classList.remove('active');
          });
          chip.classList.add('active');
          activeFilter = chip.dataset.filter || 'all';
          aplicarFiltroYBusqueda();
        });
      });

      if (searchInput && !searchInput._jcdcBound) {
        searchInput._jcdcBound = true;
        searchInput.addEventListener('input', aplicarFiltroYBusqueda);
      }

      setTimeout(aplicarFiltroYBusqueda, 0);
    }


    let html = '';
    function esServicioExclusivo(s) {
      return /puesta a punto/i.test(String((s && s.label) || '')) || !!(s && s._jcdcExclusivo);
    }
    Object.keys(svcs).forEach(function (id) {
      if (esServicioExclusivo(svcs[id]) && !svcs[id]._jcdcExclusivo) {
        svcs[id]._jcdcExclusivo = true;
        svcs[id].label = 'Instalación de Equipos de Oficina y Red';
        svcs[id].desc = 'PCs, Office, impresoras, WiFi y red local';
      }
      if (id === 'reparacion' && svcs[id]) {
        svcs[id].desc = 'Reparación, instalación y configuración de PC, impresoras y redes';
      }
    });


    // ✅ Exclusivo primero; el resto mantiene su campo "order" (fallback: 999 al final)
    const orderedIds = Object.keys(svcs).sort(function (a, b) {
      const ea = esServicioExclusivo(svcs[a]) ? 0 : 1;
      const eb = esServicioExclusivo(svcs[b]) ? 0 : 1;
      if (ea !== eb) return ea - eb;
      const oa = (svcs[a].order !== undefined) ? svcs[a].order : 999;
      const ob = (svcs[b].order !== undefined) ? svcs[b].order : 999;
      return oa - ob;
    });
    orderedIds.forEach(function (id) {
      const s = svcs[id];
      const excl = esServicioExclusivo(s);
      html += '<label class="svc-card' + (excl ? ' svc-card--exclusive' : '') + '" data-service="' + id + '" data-category="' + (s.category || 'otros') + '">';
      html += '  <input type="radio" name="service" value="' + id + '" style="display:none;">';
      if (excl) {
        html += '  <span class="svc-card__badge"><i class="fa-solid fa-star"></i> SERVICIO EXCLUSIVO</span>';
      }
      html += '  <div class="svc-card__head">';
      html += '    <span class="svc-card__icon"><i class="fa-solid ' + (s.icon || 'fa-circle') + '"></i></span>';
      html += '    <span class="svc-card__name">' + s.label + '</span>';
      html += '  </div>';
      html += '  <span class="svc-card__desc">' + (s.desc || '') + '</span>';
      html += '</label>';
    });


    host.innerHTML = html;
    host.className = 'svc-cards-grid'; // ✅ Forzamos al contenedor a ser la cuadrícula

        host.querySelectorAll('[data-service]').forEach(function (opt) {
      opt.addEventListener('click', async function (e) {
        e.preventDefault();
        const servicioId = opt.dataset.service;
        const yaSeleccionado = (self.service === servicioId) && opt.classList.contains('checked');

        host.querySelectorAll('[data-service]').forEach(function (o) {
          o.classList.remove('checked');
          const inp = o.querySelector('input');
          if (inp) inp.checked = false;
        });

        if (yaSeleccionado) {
          self.service = null;
          self.values = {};
          self._aplicarFiltrosExtras(null);
          self.updateNextBtn();
          return;
        }

        self.cotizacionUnlocked = true;
        opt.classList.add('checked');
        const input = opt.querySelector('input');
        if (input) input.checked = true;
        self.service = servicioId;
        self.loadDefaults();
        self._aplicarFiltrosExtras(servicioId);
        self.updateNextBtn();
      });
    });

  },

  _aplicarFiltrosExtras(serviceId) {
    if (!this.extrasDef) return;
        if (/pentest/i.test(String(serviceId || ''))) {
      QuoteWizard.extrasDef.respaldo_cloud = QuoteWizard.extrasDef.respaldo_cloud || { label: 'Entrega cifrada de evidencias técnicas en la nube', price: 1200 };
      QuoteWizard.extrasDef.respaldo_cloud.onlyFor = [serviceId];
    }

    if (/wifi|wlan|wireless/i.test(String(serviceId || ''))) {
      QuoteWizard.extrasDef.respaldo_cloud = QuoteWizard.extrasDef.respaldo_cloud || { label: 'Respaldo automático en nube de la controladora WiFi', price: 1200 };
      QuoteWizard.extrasDef.monitoreo_247 = QuoteWizard.extrasDef.monitoreo_247 || { label: 'Alertas de AP caído y saturación RF 24/7', price: 1800 };
      QuoteWizard.extrasDef.respaldo_cloud.onlyFor = [serviceId];
      QuoteWizard.extrasDef.monitoreo_247.onlyFor = [serviceId];
    }

    const esWebExtra = /web/i.test(String(serviceId || ''));
    const esExclExtra = !!(QuoteWizard.services[serviceId] && QuoteWizard.services[serviceId]._jcdcExclusivo);
    const esFwExtra = /firewall|pfsense|forti/i.test(String(serviceId || ''));
    const esVpnExtra = /vpn/i.test(String(serviceId || ''));
    const esPentestExtra = /pentest/i.test(String(serviceId || ''));
    const permitirCloud = esWebExtra || esExclExtra || esFwExtra || esVpnExtra || esPentestExtra;
    const permitirMon = esFwExtra || esVpnExtra;
    const extrasLocales = {
      respaldo_cloud: { label: 'Configuración de respaldo en la nube', price: 1200, onlyFor: permitirCloud ? ['support', 'red', 'audit', serviceId] : ['support', 'red', 'audit'] },
      monitoreo_247:  { label: 'Alertas y monitoreo continuo 24/7',    price: 1800, onlyFor: permitirMon ? ['support', 'red', 'audit', serviceId] : ['support', 'red', 'audit'] }
    };
    if (QuoteWizard.extrasDef.respaldo_cloud && permitirCloud) {
      QuoteWizard.extrasDef.respaldo_cloud.onlyFor = extrasLocales.respaldo_cloud.onlyFor;
    }
    if (QuoteWizard.extrasDef.monitoreo_247 && permitirMon) {
      QuoteWizard.extrasDef.monitoreo_247.onlyFor = extrasLocales.monitoreo_247.onlyFor;
    }





    Object.keys(extrasLocales).forEach(function (k) {
      if (!QuoteWizard.extrasDef[k]) QuoteWizard.extrasDef[k] = extrasLocales[k];
    });

    document.querySelectorAll('[data-extra]').forEach(function (opt) {
      const key = opt.dataset.extra;
      const def = QuoteWizard.extrasDef[key];
      if (!def) return;
      const excl = def.excludes || [];
      const onlyFor = def.onlyFor || null;
      const hidden = (excl.indexOf(serviceId) !== -1)
        || (onlyFor && onlyFor.indexOf(serviceId) === -1)
        || (serviceId === 'accesorios' && key === 'training')
        || (serviceId === 'support' && key === 'onsite')
        || (serviceId === 'training' && key === 'training');

      const nameEl = opt.querySelector('.quote-option__name');
      if (nameEl) {
        if (!nameEl.dataset.baseLabel) nameEl.dataset.baseLabel = nameEl.textContent.trim();
        if (serviceId === 'accesorios') {
          if (key === 'docs') nameEl.textContent = 'Ficha técnica y detalle de piezas';
          else if (key === 'certificate') nameEl.textContent = 'Constancia escrita de garantía';
          else if (key === 'onsite') nameEl.textContent = 'Entrega presencial / a domicilio';
          else nameEl.textContent = nameEl.dataset.baseLabel;
        } else if (serviceId === 'reparacion') {
          if (key === 'docs') nameEl.textContent = 'Informe técnico de diagnóstico y reparación';
          else if (key === 'certificate') nameEl.textContent = 'Certificado de reparación y garantía';
          else if (key === 'onsite') nameEl.textContent = 'Visita técnica presencial (cobro único)';
          else nameEl.textContent = nameEl.dataset.baseLabel;
        } else if (serviceId === 'support') {
          if (key === 'docs') nameEl.textContent = 'Documentación de red e inventario mensual';
          else if (key === 'certificate') nameEl.textContent = 'Constancia de cobertura y SLA';
          else if (key === 'training') nameEl.textContent = 'Inducción al equipo en uso de soporte (4h)';
          else if (key === 'urgent') nameEl.textContent = 'Activación prioritaria (< 48h)';
          else nameEl.textContent = nameEl.dataset.baseLabel;
        } else if (serviceId === 'training') {
          if (key === 'docs') nameEl.textContent = 'Material y guías prácticas en PDF';
          else if (key === 'certificate') nameEl.textContent = 'Certificado oficial de participación';
          else if (key === 'onsite') nameEl.textContent = 'Modalidad presencial en sitio (traslado único)';
          else if (key === 'urgent') nameEl.textContent = 'Inicio intensivo / prioritario (< 1 semana)';
          else nameEl.textContent = nameEl.dataset.baseLabel;
        } else if (serviceId === 'red') {
          if (key === 'docs') nameEl.textContent = 'Plano lógico, direccionamiento IP y VLANs';
          else if (key === 'certificate') nameEl.textContent = 'Certificado de implementación y pruebas de red';
          else if (key === 'onsite') nameEl.textContent = 'Levantamiento y ventana técnica en sitio (cobro único)';
          else if (key === 'training') nameEl.textContent = 'Capacitación operativa de red (4h)';
          else if (key === 'respaldo_cloud') nameEl.textContent = 'Respaldo automático en nube de configs (routers/switches)';
          else if (key === 'monitoreo_247') nameEl.textContent = 'Monitoreo SNMP y alertas de enlaces 24/7';
          else if (key === 'urgent') nameEl.textContent = 'Despliegue prioritario (< 1 semana)';
          else nameEl.textContent = nameEl.dataset.baseLabel;
        } else if (serviceId === 'audit') {
          if (key === 'docs') nameEl.textContent = 'Informe ejecutivo de hallazgos y remediación';
          else if (key === 'certificate') nameEl.textContent = 'Constancia de auditoría y hardening';
          else if (key === 'onsite') nameEl.textContent = 'Inspección física y revisión en sitio (cobro único)';
          else if (key === 'training') nameEl.textContent = 'Charla de concientización en seguridad (4h)';
          else if (key === 'respaldo_cloud') nameEl.textContent = 'Respaldo cifrado de evidencias y configuraciones';
          else if (key === 'monitoreo_247') nameEl.textContent = 'Alertas de eventos críticos y accesos 24/7';
          else if (key === 'urgent') nameEl.textContent = 'Auditoría prioritaria (< 1 semana)';
          else nameEl.textContent = nameEl.dataset.baseLabel;
        } else if (/cctv/i.test(String(serviceId || ''))) {
          if (key === 'docs') nameEl.textContent = 'Plano de ubicación de cámaras, IPs y accesos';
          else if (key === 'certificate') nameEl.textContent = 'Certificado de instalación y pruebas de grabación';
          else if (key === 'onsite') nameEl.textContent = 'Levantamiento técnico previo en sitio (cobro único)';
          else if (key === 'training') nameEl.textContent = 'Inducción en uso de NVR y app móvil (4h)';
          else if (key === 'urgent') nameEl.textContent = 'Instalación prioritaria (< 1 semana)';
          else nameEl.textContent = nameEl.dataset.baseLabel;
        } else if (/web/i.test(String(serviceId || ''))) {
          if (key === 'docs') nameEl.textContent = 'Manual de administración, accesos y arquitectura web';
          else if (key === 'certificate') nameEl.textContent = 'Constancia de entrega, dominio y publicación SSL';
          else if (key === 'onsite') nameEl.textContent = 'Reunión presencial de levantamiento (cobro único)';
          else if (key === 'training') nameEl.textContent = 'Capacitación en gestión de contenido web (4h)';
          else if (key === 'respaldo_cloud') nameEl.textContent = 'Respaldos automáticos externos (sitio y BD)';
          else if (key === 'urgent') nameEl.textContent = 'Publicación prioritaria (< 1 semana)';
          else nameEl.textContent = nameEl.dataset.baseLabel;
        } else if (/firewall|pfsense|forti/i.test(String(serviceId || ''))) {
          if (key === 'docs') nameEl.textContent = 'Matriz de reglas, zonas NAT y política perimetral';
          else if (key === 'certificate') nameEl.textContent = 'Certificado de implementación y pruebas de firewall';
          else if (key === 'onsite') nameEl.textContent = 'Instalación en rack y ventana de corte en sitio (cobro único)';
          else if (key === 'training') nameEl.textContent = 'Inducción en gestión de reglas y logs (4h)';
          else if (key === 'respaldo_cloud') nameEl.textContent = 'Respaldo cifrado automático de config del firewall';
          else if (key === 'monitoreo_247') nameEl.textContent = 'Alertas de intrusión, bloqueos y caída WAN 24/7';
          else if (key === 'urgent') nameEl.textContent = 'Despliegue prioritario (< 1 semana)';
          else nameEl.textContent = nameEl.dataset.baseLabel;
        } else if (/vpn/i.test(String(serviceId || ''))) {
          if (key === 'docs') nameEl.textContent = 'Topología VPN, subredes, perfiles y guía de conexión';
          else if (key === 'certificate') nameEl.textContent = 'Certificado de implementación y pruebas de túnel VPN';
          else if (key === 'onsite') nameEl.textContent = 'Configuración presencial en sede principal (cobro único)';
          else if (key === 'training') nameEl.textContent = 'Inducción en alta/baja de usuarios VPN y MFA (4h)';
          else if (key === 'respaldo_cloud') nameEl.textContent = 'Respaldo cifrado de claves, certificados y config VPN';
          else if (key === 'monitoreo_247') nameEl.textContent = 'Alertas de caída de túneles Site-to-Site 24/7';
          else if (key === 'urgent') nameEl.textContent = 'Despliegue VPN prioritario (< 1 semana)';
          else nameEl.textContent = nameEl.dataset.baseLabel;
        } else if (/pentest/i.test(String(serviceId || ''))) {
          if (key === 'docs') nameEl.textContent = 'Informe técnico PoC, severidad CVSS y remediación';
          else if (key === 'certificate') nameEl.textContent = 'Carta / constancia de ejecución de pentest';
          else if (key === 'onsite') nameEl.textContent = 'Pruebas internas presenciales en red local (cobro único)';
          else if (key === 'training') nameEl.textContent = 'Sesión de revisión de hallazgos con equipo TI (4h)';
          else if (key === 'respaldo_cloud') nameEl.textContent = 'Entrega cifrada de evidencias técnicas en la nube';
          else if (key === 'urgent') nameEl.textContent = 'Ventana de pruebas prioritaria (< 1 semana)';
          else nameEl.textContent = nameEl.dataset.baseLabel;
        } else if (QuoteWizard.services[serviceId] && QuoteWizard.services[serviceId]._jcdcExclusivo) {
          if (key === 'docs') nameEl.textContent = 'Inventario de equipos, IPs y accesos de oficina';
          else if (key === 'certificate') nameEl.textContent = 'Acta de instalación y entrega operativa';
          else if (key === 'onsite') nameEl.textContent = 'Levantamiento previo en oficina (cobro único)';
          else if (key === 'training') nameEl.textContent = 'Inducción básica al personal de oficina (4h)';
          else if (key === 'respaldo_cloud') nameEl.textContent = 'Respaldo en la nube de carpetas de oficina';
          else if (key === 'urgent') nameEl.textContent = 'Instalación prioritaria (< 1 semana)';
          else nameEl.textContent = nameEl.dataset.baseLabel;
        } else {
          nameEl.textContent = nameEl.dataset.baseLabel;
        }




      }


      if (/wifi|wlan|wireless/i.test(String(serviceId || '')) && nameEl) {
        if (key === 'docs') nameEl.textContent = 'Mapa de calor RF, plan de canales y ubicación de APs';
        else if (key === 'certificate') nameEl.textContent = 'Certificado de cobertura y pruebas de roaming WiFi';
        else if (key === 'onsite') nameEl.textContent = 'Site survey presencial con mediciones RF (cobro único)';
        else if (key === 'training') nameEl.textContent = 'Inducción en controladora UniFi / Omada (4h)';
        else if (key === 'respaldo_cloud') nameEl.textContent = 'Respaldo automático en nube de la controladora WiFi';
        else if (key === 'monitoreo_247') nameEl.textContent = 'Alertas de AP caído y saturación RF 24/7';
        else if (key === 'urgent') nameEl.textContent = 'Estudio y despliegue prioritario (< 1 semana)';
      }
      if (/cableado|estructurado|utp|cat6|fibra/i.test(String(serviceId || '')) && nameEl) {
        if (key === 'docs') nameEl.textContent = 'Plano de nodos, numeración de patch panel y mapa de red';
        else if (key === 'certificate') nameEl.textContent = 'Reporte de certificación y pruebas por punto';
        else if (key === 'onsite') nameEl.textContent = 'Levantamiento físico de rutas y ductos en sitio (cobro único)';
        else if (key === 'training') nameEl.textContent = 'Inducción de identificación y mantenimiento del rack (4h)';
        else if (key === 'urgent') nameEl.textContent = 'Tendido y terminación prioritaria (< 1 semana)';
      }
      if (/pentest/i.test(String(serviceId || '')) && nameEl) {
        if (key === 'docs') nameEl.textContent = 'Informe técnico PoC, severidad CVSS y remediación';
        else if (key === 'certificate') nameEl.textContent = 'Carta / constancia de ejecución de pentest';
        else if (key === 'onsite') nameEl.textContent = 'Pruebas internas presenciales en red local (cobro único)';
        else if (key === 'training') nameEl.textContent = 'Sesión de revisión de hallazgos con equipo TI (4h)';
        else if (key === 'respaldo_cloud') nameEl.textContent = 'Entrega cifrada de evidencias técnicas en la nube';
        else if (key === 'urgent') nameEl.textContent = 'Ventana de pruebas prioritaria (< 1 semana)';
      }

      opt.dataset.hidden = hidden ? 'true' : 'false';
      opt.style.display = hidden ? 'none' : '';
      if (hidden) {
        const input = opt.querySelector('input');
        if (input && input.checked) {
          input.checked = false;
          opt.classList.remove('checked');
          QuoteWizard.extras[key] = false;
        }
      }
    });
  },


  async sha256Hex(str) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
    return [...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, '0')).join('');
  },

  async verificarPassword(input) {
    const sec = window.SOPORTE_CONFIG.security || {};
    if (sec.facturaPasswordHash) {
      const hash = await this.sha256Hex(input + (sec.facturaSalt || ''));
      return hash === sec.facturaPasswordHash;
    }
    return input === (sec.facturaPassword || '');
  },

  _inyectarEstilosModal() {
    if (document.getElementById('jcdc-pwd-modal-styles')) return;
    const style = document.createElement('style');
    style.id = 'jcdc-pwd-modal-styles';
    style.textContent = `
      .pwd-overlay {
        position: fixed !important;
        inset: 0 !important;
        z-index: 100001 !important;
        background: rgba(0, 0, 0, 0.78) !important;
        backdrop-filter: blur(8px) !important;
        -webkit-backdrop-filter: blur(8px) !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        padding: 16px !important;
        margin: 0 !important;
        animation: jcdcPwdFadeIn 0.25s ease;
      }
      .pwd-overlay--closing { animation: jcdcPwdFadeOut 0.22s ease forwards; }
      @keyframes jcdcPwdFadeIn  { from { opacity: 0; } to { opacity: 1; } }
      @keyframes jcdcPwdFadeOut { from { opacity: 1; } to { opacity: 0; } }

      .pwd-modal {
        position: relative !important;
        width: 100% !important;
        max-width: 420px !important;
        padding: 40px 28px 28px !important;
        background: #13131a !important;
        border: 1.5px solid #ff3333 !important;
        border-radius: 12px !important;
        box-shadow: 0 25px 60px rgba(0,0,0,0.6), 0 0 40px rgba(255,51,51,0.25) !important;
        text-align: center !important;
        color: #f0f0ff !important;
        font-family: 'Rajdhani', system-ui, sans-serif !important;
        animation: jcdcPwdPopIn 0.35s cubic-bezier(0.34, 1.56, 0.64, 1);
      }
      @keyframes jcdcPwdPopIn {
        from { opacity: 0; transform: scale(0.9) translateY(20px); }
        to   { opacity: 1; transform: scale(1) translateY(0); }
      }
      .pwd-modal::before {
        content: '';
        position: absolute;
        top: 0; left: 0; right: 0;
        height: 3px;
        background: linear-gradient(90deg, transparent, #ff3333, transparent);
        border-radius: 12px 12px 0 0;
      }

      .pwd-modal__icon {
        width: 64px; height: 64px;
        margin: 0 auto 16px;
        display: flex !important;
        align-items: center;
        justify-content: center;
        background: rgba(255, 51, 51, 0.08);
        border: 1.5px solid rgba(255, 51, 51, 0.4);
        border-radius: 50%;
        color: #ff3333;
        font-size: 1.5rem;
        box-shadow: 0 0 25px rgba(255, 51, 51, 0.3);
      }
      .pwd-modal__title {
        font-family: 'Orbitron', system-ui, sans-serif !important;
        font-size: 1.05rem !important;
        font-weight: 800;
        letter-spacing: 0.15em;
        color: #ff3333 !important;
        margin: 0 0 12px !important;
        text-shadow: 0 0 12px rgba(255, 51, 51, 0.5);
      }
      .pwd-modal__desc {
        font-size: 0.88rem;
        color: #a0a8b8 !important;
        line-height: 1.6;
        margin: 0 0 20px !important;
      }
      .pwd-modal__desc strong { color: #ff3333 !important; }

      .pwd-modal__field {
        position: relative;
        display: flex !important;
        align-items: center;
        margin: 0 0 10px !important;
      }
      .pwd-modal__field > i {
        position: absolute;
        left: 16px;
        color: #6a7080;
        pointer-events: none;
        font-size: 0.95rem;
        z-index: 2;
      }
      .pwd-modal__field input {
        width: 100% !important;
        padding: 14px 16px 14px 44px !important;
        background: #0a0a0f !important;
        border: 1.5px solid rgba(0, 240, 255, 0.15) !important;
        border-radius: 6px !important;
        color: #f0f0ff !important;
        font-family: 'Share Tech Mono', monospace !important;
        font-size: 0.95rem !important;
        letter-spacing: 0.1em;
        outline: none !important;
        box-shadow: none !important;
        transition: border-color 0.2s, box-shadow 0.2s;
        box-sizing: border-box !important;
      }
      .pwd-modal__field input:focus {
        border-color: #ff3333 !important;
        box-shadow: 0 0 0 3px rgba(255, 51, 51, 0.15) !important;
      }
      .pwd-modal__field input.pwd-shake {
        animation: jcdcPwdShake 0.4s ease;
      }
      .pwd-modal__field--otp { position: relative; }
      .pwd-modal__field--otp input { padding-right: 48px !important; }
      .pwd-otp-eye {
        position: absolute;
        right: 10px; top: 50%; transform: translateY(-50%);
        width: 34px; height: 34px;
        background: transparent; border: none;
        color: #6a7080; cursor: pointer;
        display: flex; align-items: center; justify-content: center;
        border-radius: 50%;
        transition: all 0.2s;
        z-index: 3;
      }
      .pwd-otp-eye:hover { color: #ff3333; background: rgba(255,51,51,0.1); }
      @keyframes jcdcPwdShake {
        0%, 100% { transform: translateX(0); }
        20%      { transform: translateX(-8px); }
        40%      { transform: translateX(8px); }
        60%      { transform: translateX(-6px); }
        80%      { transform: translateX(6px); }
      }

      .pwd-modal__error {
        min-height: 1.2em;
        margin: 0 0 16px !important;
        font-family: 'Share Tech Mono', monospace;
        font-size: 0.75rem;
        color: #ff3333 !important;
        letter-spacing: 0.05em;
        text-align: center;
      }

      .pwd-modal__actions {
        display: flex !important;
        gap: 10px;
        justify-content: center;
      }
      .pwd-btn {
        flex: 1;
        padding: 14px 20px;
        border-radius: 6px;
        font-family: 'Orbitron', system-ui, sans-serif;
        font-size: 0.78rem;
        font-weight: 700;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        cursor: pointer;
        transition: all 0.25s ease;
        border: 1.5px solid;
        display: inline-flex !important;
        align-items: center;
        justify-content: center;
        gap: 8px;
      }
      .pwd-btn--primary {
        background: linear-gradient(135deg, rgba(255, 51, 51, 0.15), rgba(184, 41, 221, 0.1));
        border-color: #ff3333;
        color: #ff3333;
      }
      .pwd-btn--primary:hover:not(:disabled) {
        background: #ff3333;
        color: #0a0a0f;
        box-shadow: 0 0 25px rgba(255, 51, 51, 0.55);
      }
      .pwd-btn--primary:disabled { opacity: 0.5; cursor: wait; }
      .pwd-btn--ghost {
        background: transparent;
        border-color: rgba(0, 240, 255, 0.2);
        color: #a0a8b8;
      }
      .pwd-btn--ghost:hover {
        border-color: #a0a8b8;
        color: #f0f0ff;
      }

      .pwd-modal__close {
        position: absolute !important;
        top: 10px;
        right: 12px;
        width: 30px; height: 30px;
        background: transparent;
        border: none;
        color: #6a7080;
        font-size: 1.4rem;
        line-height: 1;
        cursor: pointer;
        border-radius: 50%;
        transition: all 0.2s;
      }
      .pwd-modal__close:hover {
        background: rgba(255, 51, 51, 0.12);
        color: #ff3333;
      }

      body.jcdc-modal-open .cursor-dot,
      body.jcdc-modal-open .cursor-ring { z-index: 100002 !important; }
      body.jcdc-modal-open { cursor: none; }
      body.jcdc-modal-open a,
      body.jcdc-modal-open button,
      body.jcdc-modal-open input { cursor: none; }

      @media (max-width: 480px) {
        .pwd-modal { padding: 32px 20px 20px !important; }
        .pwd-modal__icon { width: 52px; height: 52px; font-size: 1.25rem; margin-bottom: 12px; }
        .pwd-modal__title { font-size: 0.92rem !important; letter-spacing: 0.1em; }
        .pwd-modal__actions { flex-direction: column-reverse; }
      }
    `;
    document.head.appendChild(style);
  },

  async pedirPasswordFactura() {
    if (window.auth && window.auth.currentUser && this._loggedInHere) {
      this.facturaUnlocked = true;
      this._activarModoAdmin();
      return true;
    }

    this._inyectarEstilosModal();

    const self = this;
    return new Promise(function (resolve) {
      const overlay = document.createElement('div');
      overlay.className = 'pwd-overlay';
      overlay.innerHTML = `
        <div class="pwd-modal" role="dialog" aria-modal="true">
          <div class="pwd-modal__icon"><i class="fa-solid fa-lock"></i></div>
          <h3 class="pwd-modal__title">ACCESO RESTRINGIDO</h3>
          <p class="pwd-modal__desc">La generación de <strong>FACTURAS</strong> requiere acceso de administrador.<br>
          Las cotizaciones siguen disponibles sin restricción.</p>
          <div class="pwd-modal__field">
            <i class="fa-solid fa-envelope"></i>
            <input type="email" id="pwdFacturaEmail" autocomplete="email" placeholder="Email" />
          </div>
          <div class="pwd-modal__field">
            <i class="fa-solid fa-key"></i>
            <input type="password" id="pwdFacturaInput" autocomplete="current-password" placeholder="Contraseña" />
          </div>
          <p class="pwd-modal__error" id="pwdFacturaError"></p>
          <div class="pwd-modal__actions">
            <button type="button" class="pwd-btn pwd-btn--ghost" id="pwdFacturaCancel">Cancelar</button>
            <button type="button" class="pwd-btn pwd-btn--primary" id="pwdFacturaOk">
              <i class="fa-solid fa-unlock"></i> Entrar
            </button>
          </div>
          <button type="button" class="pwd-modal__close" id="pwdFacturaClose" aria-label="Cerrar">×</button>
        </div>
      `;
      document.body.appendChild(overlay);
      document.body.classList.add('jcdc-modal-open');

      const emailInp = overlay.querySelector('#pwdFacturaEmail');
      const input = overlay.querySelector('#pwdFacturaInput');
      const error = overlay.querySelector('#pwdFacturaError');
      const ok = overlay.querySelector('#pwdFacturaOk');
      const cancel = overlay.querySelector('#pwdFacturaCancel');
      const close = overlay.querySelector('#pwdFacturaClose');

      setTimeout(function () { input.focus(); }, 80);

      function cerrar(resultado) {
        document.body.classList.remove('jcdc-modal-open');
        overlay.classList.add('pwd-overlay--closing');
        setTimeout(function () { overlay.remove(); }, 220);
        resolve(resultado);
      }

      async function intentar() {
        const email = emailInp.value.trim();
        const pass = input.value;
        if (!email || !pass) {
          error.textContent = 'Completa email y contraseña';
          return;
        }
        if (!window.auth) {
          error.textContent = 'Error: Firebase Auth no disponible';
          return;
        }
        ok.disabled = true;
        try {
          await window.auth.signInWithEmailAndPassword(email, pass);
          try { sessionStorage.setItem('jcdc_admin_cotizador', '1'); } catch (e) {}
          self._loggedInHere = true;
          self.facturaUnlocked = true;
          self._tipoAcceso = 'admin';
          if (typeof Toast !== 'undefined') Toast.show('Acceso concedido', 'success', 1800);
          self._activarModoAdmin();
          cerrar(true);
        } catch (e) {
          ok.disabled = false;
          const code = e.code || '';
          let msg = 'Error al iniciar sesión';
          if (code === 'auth/wrong-password' || code === 'auth/invalid-credential' || code === 'auth/invalid-login-credentials') msg = '❌ Contraseña incorrecta';
          else if (code === 'auth/user-not-found') msg = '❌ Usuario no encontrado';
          else if (code === 'auth/invalid-email') msg = '❌ Email inválido';
          else if (code === 'auth/too-many-requests') msg = '⏳ Demasiados intentos. Espera un momento.';
          else if (code === 'auth/network-request-failed') msg = '⚠️ Error de conexión';
          error.textContent = msg;
          input.value = '';
          input.classList.add('pwd-shake');
          setTimeout(function () { input.classList.remove('pwd-shake'); }, 400);
        }
      }

      ok.addEventListener('click', intentar);
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') intentar();
        if (e.key === 'Escape') cerrar(false);
      });
      emailInp.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') input.focus();
      });
      cancel.addEventListener('click', function () { cerrar(false); });
      close.addEventListener('click', function () { cerrar(false); });
      overlay.addEventListener('click', function (e) {
        if (e.target === overlay) cerrar(false);
      });
    });
  },

  async pedirCodigoOTP() {
    if (this.cotizacionUnlocked) return true;

    document.querySelectorAll('.pwd-overlay').forEach(function (el) {
      if (el.parentNode) el.parentNode.removeChild(el);
    });
    document.body.classList.remove('jcdc-modal-open');

    this._inyectarEstilosModal();

    const self = this;
    return new Promise(function (resolve) {
      const overlay = document.createElement('div');
      overlay.className = 'pwd-overlay pwd-overlay--otp';
      overlay.innerHTML = `
        <div class="pwd-modal pwd-modal--otp" role="dialog" aria-modal="true">
          <div class="pwd-modal__icon">
            <i class="fa-solid fa-shield-halved"></i>
          </div>
          <h3 class="pwd-modal__title">ACCESO TEMPORAL</h3>
          <p class="pwd-modal__desc">Ingresa el <strong>código temporal</strong> que el administrador te proporcionará, o tu <strong>clave de administrador</strong>.<br><span style="font-size:0.82rem;">El código es de <strong>un solo uso</strong> y vence en <strong>20 minutos</strong>.</span></p>
          <div class="pwd-modal__field pwd-modal__field--otp">
            <i class="fa-solid fa-key"></i>
            <input type="password" id="otpInput" autocomplete="off" placeholder="Código o clave admin" maxlength="50" />
            <button type="button" class="pwd-otp-eye" id="otpToggle" aria-label="Mostrar">
              <i class="fa-solid fa-eye"></i>
            </button>
          </div>
          <p class="pwd-modal__error" id="otpError"></p>
          <div id="otpTimer" style="display:none; font-family: 'Share Tech Mono', monospace; font-size: 0.85rem; color: #00f0ff; text-align: center; margin-bottom: 12px; letter-spacing: 0.1em;"></div>
          <div style="display: flex; flex-direction: column; gap: 8px;">
            <button type="button" class="pwd-btn" id="otpSolicitar" style="background: linear-gradient(135deg, rgba(0,240,255,0.15), rgba(0,255,136,0.1)); border-color: #00f0ff; color: #00f0ff; width: 100%;">
              <i class="fa-solid fa-paper-plane"></i> Solicitar código
            </button>
            <div style="display: flex; gap: 10px;">
              <button type="button" class="pwd-btn pwd-btn--ghost" id="otpCancel" style="flex: 1;">Cancelar</button>
              <button type="button" class="pwd-btn pwd-btn--primary" id="otpOk" style="flex: 1;">
                <i class="fa-solid fa-unlock"></i> Aceptar
              </button>
            </div>
          </div>
          <button type="button" class="pwd-modal__close" id="otpClose" aria-label="Cerrar">×</button>
        </div>
      `;
      document.body.appendChild(overlay);
      document.body.classList.add('jcdc-modal-open');

      const input = overlay.querySelector('#otpInput');
      const error = overlay.querySelector('#otpError');
      const ok = overlay.querySelector('#otpOk');
      const cancel = overlay.querySelector('#otpCancel');
      const close = overlay.querySelector('#otpClose');
      const solicitar = overlay.querySelector('#otpSolicitar');
      const timerEl = overlay.querySelector('#otpTimer');
      const otpToggle = overlay.querySelector('#otpToggle');

      let intervalTimer = null;
      let expiresAt = null;
      let cerrado = false;

      setTimeout(function () { input.focus(); }, 80);

      function cerrar(res) {
        if (cerrado) return;
        cerrado = true;
        if (intervalTimer) clearInterval(intervalTimer);
        document.body.classList.remove('jcdc-modal-open');
        overlay.classList.add('pwd-overlay--closing');
        setTimeout(function () {
          if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
        }, 200);
        resolve(res);
      }

      function actualizarTimer() {
        if (!expiresAt) return;
        const restante = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
        if (restante <= 0) {
          timerEl.textContent = '⏱ Código expirado — solicita otro';
          timerEl.style.color = '#ff3333';
          if (intervalTimer) clearInterval(intervalTimer);
          return;
        }
        const min = Math.floor(restante / 60);
        const seg = String(restante % 60).padStart(2, '0');
        timerEl.style.color = restante < 180 ? '#ffaa00' : '#00f0ff';
        timerEl.textContent = '⏱ Tiempo restante: ' + min + ':' + seg;
      }

      async function solicitarCodigo() {
        if (solicitar.disabled) return;
        solicitar.disabled = true;
        solicitar.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Enviando...';
        error.textContent = '';
        error.style.color = '#ff3333';

        var horaRD = parseInt(
          new Intl.DateTimeFormat('en-US', {
            timeZone: 'America/Santo_Domingo',
            hour: 'numeric',
            hour12: false
          }).format(new Date()),
          10
        );
        var saludo = (horaRD >= 5 && horaRD < 12) ? 'buenos días'
                   : (horaRD >= 12 && horaRD < 19) ? 'buenas tardes'
                   : 'buenas noches';
        var waMsg = encodeURIComponent(
          'Hola Julio C. Durán Casado, ' + saludo + '. Estoy intentando generar una cotización desde el cotizador de tu sitio web y el sistema me solicita un código de acceso temporal. ¿Podrías facilitármelo, por favor? Muchas gracias.'
        );
        var wa = String((window.SOPORTE_CONFIG && window.SOPORTE_CONFIG.whatsapp) || 'ing.jcdurancasado').replace(/^@/, '');
        window.open('https://wa.me/' + wa + '?text=' + waMsg, '_blank', 'noopener');

        const apiBase = (window.SOPORTE_CONFIG && window.SOPORTE_CONFIG.apiBaseUrl) || 'https://jcdcapi.vercel.app';

        try {
          const r = await fetch(apiBase + '/api/solicitar-codigo', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({})
          });
          const d = await r.json();

          if (d.ok) {
            expiresAt = Date.now() + (d.expiresIn * 1000);
            timerEl.style.display = 'block';
            actualizarTimer();
            intervalTimer = setInterval(actualizarTimer, 1000);
            error.textContent = '✓ Código enviado. Confírmalo por WhatsApp.';
            error.style.color = '#00ff88';
            if (typeof Toast !== 'undefined') Toast.show('Código solicitado', 'success', 1800);
          } else {
            error.textContent = d.error || 'Error solicitando código';
            error.style.color = '#ff3333';
          }
        } catch (e) {
          error.textContent = 'Error de conexión';
          error.style.color = '#ff3333';
        } finally {
          solicitar.disabled = false;
          solicitar.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Solicitar código';
        }
      }

      async function validarCodigo() {
        if (ok.disabled) return;
        const valor = input.value.trim();
        if (!valor) {
          error.textContent = 'Ingresa un código o clave';
          error.style.color = '#ff3333';
          return;
        }

        const esOTP = /^\d{6}$/.test(valor);
        ok.disabled = true;
        error.textContent = 'Verificando...';
        error.style.color = '#00f0ff';

        const apiBase = (window.SOPORTE_CONFIG && window.SOPORTE_CONFIG.apiBaseUrl) || 'https://jcdcapi.vercel.app';

        try {
          if (!esOTP) {
            const r = await fetch(apiBase + '/api/validar-admin-key', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ clave: valor })
            });
            const d = await r.json();
            if (d.ok && d.admin) {
              try { sessionStorage.setItem('jcdc_admin_cotizador', '1'); } catch (e) {}
              self._loggedInHere = true;
              self.cotizacionUnlocked = true;
              self.facturaUnlocked = true;
              self._tipoAcceso = 'admin';
              if (typeof Toast !== 'undefined') Toast.show('Modo administrador activado', 'success', 1800);
              cerrar(true);
              setTimeout(function () {
                try { self._activarModoAdmin(); } catch (e) {}
                try { self._mostrarBadgeAdmin(); } catch (e) {}
              }, 400);
              return;
            } else {
              error.textContent = '❌ Clave incorrecta';
              error.style.color = '#ff3333';
              input.value = '';
              input.classList.add('pwd-shake');
              setTimeout(function () { input.classList.remove('pwd-shake'); }, 400);
            }
          } else {
            const r = await fetch(apiBase + '/api/validar-codigo', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ codigo: valor })
            });
            const d = await r.json();
            if (d.ok) {
              self.cotizacionUnlocked = true;
              self._tipoAcceso = 'client';
              self._expiraEn = Date.now() + (20 * 60 * 1000);
              if (typeof Toast !== 'undefined') Toast.show('Acceso concedido por 20 minutos', 'success', 2000);
              cerrar(true);
              setTimeout(function () {
                try { self._iniciarTimerCliente(); } catch (e) {}
                try { self._mostrarBadgeCliente(); } catch (e) {}
              }, 400);
              return;
            } else {
              error.textContent = d.error || '❌ Código incorrecto o expirado';
              error.style.color = '#ff3333';
              input.value = '';
              input.classList.add('pwd-shake');
              setTimeout(function () { input.classList.remove('pwd-shake'); }, 400);
            }
          }
        } catch (e) {
          error.textContent = 'Error de conexión';
          error.style.color = '#ff3333';
        } finally {
          ok.disabled = false;
        }
      }

      if (otpToggle) {
        otpToggle.addEventListener('click', function (e) {
          e.preventDefault();
          e.stopPropagation();
          if (input.type === 'password') {
            input.type = 'text';
            otpToggle.querySelector('i').className = 'fa-solid fa-eye-slash';
          } else {
            input.type = 'password';
            otpToggle.querySelector('i').className = 'fa-solid fa-eye';
          }
        });
      }

      solicitar.addEventListener('click', solicitarCodigo);
      ok.addEventListener('click', validarCodigo);
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); validarCodigo(); }
        if (e.key === 'Escape') cerrar(false);
      });
      cancel.addEventListener('click', function () { cerrar(false); });
      close.addEventListener('click', function () { cerrar(false); });
      overlay.addEventListener('click', function (e) {
        if (e.target === overlay) cerrar(false);
      });
    });
  },

  _confirmar(mensaje, opciones) {
    opciones = opciones || {};
    const titulo = opciones.titulo || '¿Confirmar acción?';
    const tipo = opciones.tipo || 'info';
    const okLabel = opciones.okLabel || 'Aceptar';
    const cancelLabel = opciones.cancelLabel || 'Cancelar';
    const icono = opciones.icono || (tipo === 'danger' ? 'fa-triangle-exclamation' : tipo === 'warning' ? 'fa-circle-exclamation' : 'fa-circle-question');

    return new Promise(function (resolve) {
      const overlay = document.createElement('div');
      overlay.className = 'jcdc-confirm-overlay';
      overlay.innerHTML =
        '<div class="jcdc-confirm jcdc-confirm--' + tipo + '" role="dialog" aria-modal="true">' +
        '  <div class="jcdc-confirm__icon"><i class="fa-solid ' + icono + '"></i></div>' +
        '  <h3 class="jcdc-confirm__title">' + titulo + '</h3>' +
        '  <p class="jcdc-confirm__msg">' + mensaje + '</p>' +
        '  <div class="jcdc-confirm__actions">' +
        '    <button type="button" class="jcdc-confirm__btn jcdc-confirm__btn--cancel" data-res="0">' + cancelLabel + '</button>' +
        '    <button type="button" class="jcdc-confirm__btn jcdc-confirm__btn--ok" data-res="1">' + okLabel + '</button>' +
        '  </div>' +
        '</div>';
      document.body.appendChild(overlay);

      function cerrar(res) {
        overlay.classList.add('closing');
        setTimeout(function () { overlay.remove(); }, 200);
        resolve(res);
      }

      overlay.querySelector('[data-res="0"]').addEventListener('click', function () { cerrar(false); });
      overlay.querySelector('[data-res="1"]').addEventListener('click', function () { cerrar(true); });
      overlay.addEventListener('click', function (e) { if (e.target === overlay) cerrar(false); });
      document.addEventListener('keydown', function esc(e) {
        if (e.key === 'Escape') { document.removeEventListener('keydown', esc); cerrar(false); }
        if (e.key === 'Enter') { document.removeEventListener('keydown', esc); cerrar(true); }
      });
      setTimeout(function () {
        const okBtn = overlay.querySelector('[data-res="1"]');
        if (okBtn) okBtn.focus();
      }, 80);
    });
  },

  _mostrarBadgeAdmin() {
    const self = this;
    const previo = document.getElementById('jcdcStatusBadge');
    if (previo) previo.remove();

    const badge = document.createElement('div');
    badge.id = 'jcdcStatusBadge';
    badge.className = 'jcdc-status-badge jcdc-status-badge--admin';
    badge.innerHTML =
      '<i class="fa-solid fa-user-shield jcdc-status-badge__icon"></i>' +
      '<span class="jcdc-status-badge__text">MODO ADMIN</span>' +
      '<button type="button" class="jcdc-status-badge__btn" id="jcdcBadgeLogout">BLOQUEAR</button>';
    document.body.appendChild(badge);

    const btn = badge.querySelector('#jcdcBadgeLogout');
    btn.addEventListener('click', function () {
      self._confirmar(
        'Se cerrará tu sesión de administrador.',
        { titulo: 'Bloquear', tipo: 'warning', okLabel: 'Sí, bloquear', cancelLabel: 'Atrás', icono: 'fa-lock' }
      ).then(function (ok) {
        if (ok) self._cerrarSesionAdmin();
      });
    });
  },

  _mostrarBadgeCliente() {
    const previo = document.getElementById('jcdcStatusBadge');
    if (previo) previo.remove();

    const badge = document.createElement('div');
    badge.id = 'jcdcStatusBadge';
    badge.className = 'jcdc-status-badge jcdc-status-badge--client';
    badge.innerHTML =
      '<i class="fa-solid fa-user jcdc-status-badge__icon"></i>' +
      '<span class="jcdc-status-badge__text">ACCESO TEMPORAL</span>' +
      '<span class="jcdc-status-badge__timer" id="jcdcBadgeTimer">20:00</span>';
    document.body.appendChild(badge);

    this._actualizarTimerBadge();
  },

  _actualizarTimerBadge() {
    const self = this;
    const badge = document.getElementById('jcdcStatusBadge');
    const el = document.getElementById('jcdcBadgeTimer');
    if (!el || !self._expiraEn || !badge) return;

    const restante = Math.max(0, Math.floor((self._expiraEn - Date.now()) / 1000));
    const min = Math.floor(restante / 60);
    const seg = String(restante % 60).padStart(2, '0');
    el.textContent = min + ':' + seg;

    badge.classList.remove('jcdc-status-badge--ok', 'jcdc-status-badge--warn', 'jcdc-status-badge--danger');
    if (restante <= 180) {
      badge.classList.add('jcdc-status-badge--danger');
      el.style.color = '#ff3333';
    } else if (restante <= 600) {
      badge.classList.add('jcdc-status-badge--warn');
      el.style.color = '#ffee00';
    } else {
      badge.classList.add('jcdc-status-badge--ok');
      el.style.color = '#00ff88';
    }

    if (restante <= 0) {
      clearInterval(self._timerBadge);
      self._timerBadge = null;
      self._cerrarSesionCliente();
    }
  },

  _iniciarTimerCliente() {
    const self = this;
    if (self._timerBadge) clearInterval(self._timerBadge);
    self._timerBadge = setInterval(function () { self._actualizarTimerBadge(); }, 1000);
  },

  _cerrarSesionCliente() {
    const self = this;
    if (self._timerBadge) clearInterval(self._timerBadge);
    self.cotizacionUnlocked = false;
    self._expiraEn = null;
    self._tipoAcceso = null;
    const badge = document.getElementById('jcdcStatusBadge');
    if (badge && badge.parentNode) badge.parentNode.removeChild(badge);

    this._reiniciarWizard();

    if (typeof Toast !== 'undefined') Toast.show('Acceso temporal finalizado', 'info', 2500);
  },

  _activarModoAdmin() {
    const self = this;

    const viejo = document.getElementById('adminLogoutFloat');
    if (viejo) viejo.remove();

    document.querySelectorAll('.admin-logout-float').forEach(function (el) {
      if (el.parentNode) el.parentNode.removeChild(el);
    });

    this._actualizarBadgeFactura(true);

    const validezWrap = document.getElementById('repValidezWrap');
    if (validezWrap) validezWrap.style.display = 'block';

    this._mostrarBadgeAdmin();

    if (this.currentStep === 4) {
      this._actualizarBloqueDocumentos();
      this._actualizarBloqueTargetica(this.service === 'reparacion');
    }

    this._reiniciarTimeoutAdmin();

    if (this._adminListeners) {
      this._adminListeners.forEach(function (l) {
        document.removeEventListener(l.evt, l.fn);
      });
    }
    this._adminListeners = [];
    ['mousemove', 'keydown', 'click', 'scroll'].forEach(function (evt) {
      var fn = function () { self._reiniciarTimeoutAdmin(); };
      document.addEventListener(evt, fn);
      self._adminListeners.push({ evt: evt, fn: fn });
    });
  },

  _reiniciarTimeoutAdmin() {
    const self = this;
    if (this._adminTimeout) clearTimeout(this._adminTimeout);
    this._adminTimeout = setTimeout(function () {
      if (self.facturaUnlocked) {
        if (typeof Toast !== 'undefined') Toast.show('Sesión cerrada por inactividad', 'info', 2500);
        self._cerrarSesionAdmin();
      }
    }, 30 * 60 * 1000);
  },

  _reiniciarWizard() {
    this.currentStep = 1;
    this.service = null;
    this.values = {};
    this.extras = {};
    this.reparacion = null;
    this.garantiaSeleccionada = 0;
    this.garantiaElegida = false;
    this.diasValidez = (window.SOPORTE_CONFIG && window.SOPORTE_CONFIG.documentos && window.SOPORTE_CONFIG.documentos.cotizacionValidezDias) || 15;
    this.documento = {
      tipoDoc: 'cotizacion',
      estado: 'pagada',
      cliente: { nombre: '', cedula: '', telefono: '', email: '', direccion: '' },
      observaciones: '',
      numero: '',
      fechaEmision: '',
      codigoVC: '',
      timestamp: 0
    };
    this.accesorios = {};
    this.accesoriosVariantes = {};
    this.accesoriosCatActiva = 'all';

    document.querySelectorAll('[data-service]').forEach(function (o) {
      o.classList.remove('checked');
      const inp = o.querySelector('input');
      if (inp) inp.checked = false;
    });
    document.querySelectorAll('[data-extra]').forEach(function (o) {
      o.classList.remove('checked');
      o.style.display = '';
      const inp = o.querySelector('input');
      if (inp) inp.checked = false;
    });

    if (this.els && this.els.steps && this.els.panels && this.els.progressBar) {
      this.renderStepIndicator();
      this.updateNextBtn();
      this.scrollTop();
    }
  },

  _cerrarSesionAdmin() {
    if (this._adminTimeout) clearTimeout(this._adminTimeout);
    if (this._timerBadge) { clearInterval(this._timerBadge); this._timerBadge = null; }
    try { sessionStorage.removeItem('jcdc_admin_cotizador'); } catch (e) {}
    this._loggedInHere = false;
    if (window.auth) {
      window.auth.signOut().catch(function (e) { console.warn(e); });
    }

    this.facturaUnlocked = false;
    this.cotizacionUnlocked = false;
    this._tipoAcceso = null;
    this._expiraEn = null;

    document.querySelectorAll('.admin-logout-float').forEach(function (el) {
      if (el.parentNode) el.parentNode.removeChild(el);
    });

    const badge = document.getElementById('jcdcStatusBadge');
    if (badge && badge.parentNode) badge.parentNode.removeChild(badge);

    this._actualizarBadgeFactura(false);

    const validezWrap = document.getElementById('repValidezWrap');
    if (validezWrap) validezWrap.style.display = 'none';

    this._reiniciarWizard();

    if (typeof Toast !== 'undefined') Toast.show('Sesión cerrada', 'info', 1800);
  },

  _actualizarBadgeFactura(esAdmin) {
    const btnFactura = document.querySelector('.rep-doc-btn[data-tipodoc="factura"]');
    if (!btnFactura) return;

    const badge = btnFactura.querySelector('.rep-lock-badge');
    const small = btnFactura.querySelector('small');

    if (esAdmin) {
      btnFactura.classList.add('rep-doc-btn--admin');
      btnFactura.classList.remove('rep-doc-btn--locked');
      if (small) small.textContent = 'Acceso autorizado · puedes facturar';

      if (badge) {
        badge.className = 'rep-lock-badge rep-lock-badge--admin';
        badge.innerHTML = '<i class="fa-solid fa-user-shield"></i> ADMIN · CLIC PARA SALIR';
        badge.style.cursor = 'pointer';
        badge.style.display = '';

        if (!badge._jcdcHandler) {
          badge._jcdcHandler = function (e) {
            e.stopPropagation();
            e.preventDefault();
            QuoteWizard._confirmar(
              'Se cerrará tu sesión de administrador. Tendrás que volver a iniciar sesión para generar facturas.',
              { titulo: 'Bloquear sesión', tipo: 'warning', okLabel: 'Sí, bloquear', cancelLabel: 'Atrás', icono: 'fa-lock' }
            ).then(function (ok) {
              if (ok) QuoteWizard._cerrarSesionAdmin();
            });
          };
          badge.addEventListener('click', badge._jcdcHandler);
        }
      }
    } else {
      btnFactura.classList.remove('rep-doc-btn--admin');
      btnFactura.classList.add('rep-doc-btn--locked');
      if (small) small.textContent = 'Requiere contraseña · solo personal autorizado';

      if (badge) {
        if (badge._jcdcHandler) {
          badge.removeEventListener('click', badge._jcdcHandler);
          badge._jcdcHandler = null;
        }
        badge.className = 'rep-lock-badge';
        badge.innerHTML = '<i class="fa-solid fa-lock"></i> PRIVADO';
        badge.style.cursor = '';
        badge.style.display = '';
      }
    }
  },

  loadDefaults() {
    this.values = {};
    const cfg = this.services[this.service];
    if (!cfg || !cfg.fields) return;
    cfg.fields.forEach(function (f) { this.values[f.id] = 0; }.bind(this));
  },

  renderStepIndicator() {
    const self = this;
    this.els.steps.forEach(function (step) {
      const n = parseInt(step.dataset.step, 10);
      step.classList.toggle('active', n === self.currentStep);
      step.classList.toggle('done', n < self.currentStep);
    });
    this.els.progressBar.style.width = ((this.currentStep / this.maxStep) * 100) + '%';
    this.els.panels.forEach(function (p) {
      p.classList.toggle('active', parseInt(p.dataset.panel, 10) === self.currentStep);
    });
  },

  updateNextBtn() {
    if (this.currentStep === 1 && !this.service) {
      this.els.next.disabled = true;
    } else {
      this.els.next.disabled = false;
    }
    if (this.els.back) {
      this.els.back.disabled = (this.currentStep <= 1 || this.currentStep === this.maxStep);
      this.els.back.style.display = (this.currentStep === this.maxStep) ? 'none' : '';
    }
    if (this.currentStep === this.maxStep) {
      this.els.next.classList.add('hidden');
    } else {
      this.els.next.classList.remove('hidden');
    }

    const labelSpan = this.els.next.querySelector('span');
    if (labelSpan) {
      if (this.currentStep === 3) {
        labelSpan.textContent = 'GENERAR';
      } else {
        labelSpan.textContent = 'SIGUIENTE';
      }
    }
  },

  async next() {
    if (this.currentStep >= this.maxStep) return;
    if (this.currentStep === 1 && !this.service) {
      if (typeof Toast !== 'undefined') Toast.show('Selecciona un servicio', 'info', 1800);
      return;
    }

    if (this.currentStep === 1 && this.service) {
      try {
        if (this.service === 'reparacion') {
          this.renderReparacionFields();
        } else if (this.service === 'accesorios') {
          this.renderAccesoriosFields();
        } else {
          this.renderFields();
        }
      } catch (e) {
        console.error('[JCDC next] ERROR al renderizar "' + this.service + '":', e);
        if (typeof Toast !== 'undefined') Toast.show('Error interno — revisa F12 → Console', 'error', 3500);
        return;
      }
    }

    if (this.currentStep === 2) {
      const esRep = (this.service === 'reparacion');
      const nombreEl = document.getElementById(esRep ? 'repCliente' : 'genClienteNombre');
      const telEl = document.getElementById(esRep ? 'repTelefono' : 'genClienteTelefono');
      const emailEl = document.getElementById(esRep ? 'repEmail' : 'genClienteEmail');
      const dirEl = document.getElementById(esRep ? 'repDireccion' : 'genClienteDireccion');

      const nombre = ((nombreEl && nombreEl.value) || '').trim();
      const telefono = ((telEl && telEl.value) || '').trim();
      const email = ((emailEl && emailEl.value) || '').trim();
      const direccion = ((dirEl && dirEl.value) || '').trim();
      const telDigitos = telefono.replace(/\D/g, '');

      if (nombre.length < 3) {
        if (typeof Toast !== 'undefined') Toast.show('Ingresa el nombre completo del cliente', 'warning', 2400);
        if (nombreEl) { nombreEl.focus(); nombreEl.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
        return;
      }
      if (telDigitos.length < 7 || telDigitos.length > 15) {
        if (typeof Toast !== 'undefined') Toast.show('Ingresa un teléfono válido del cliente', 'warning', 2400);
        if (telEl) { telEl.focus(); telEl.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
        return;
      }
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        if (typeof Toast !== 'undefined') Toast.show('Ingresa un correo electrónico válido', 'warning', 2400);
        if (emailEl) { emailEl.focus(); emailEl.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
        return;
      }
      if (direccion.length < 5) {
        if (typeof Toast !== 'undefined') Toast.show('Ingresa la dirección del cliente', 'warning', 2400);
        if (dirEl) { dirEl.focus(); dirEl.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
        return;
      }

      if (!this.garantiaElegida) {
        if (typeof Toast !== 'undefined') Toast.show('Selecciona una opción de garantía (incluye "Sin garantía")', 'warning', 2600);
        const garEl = document.querySelector('.rep-garantia__opts');
        if (garEl) garEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }

      if (esRep) {
        const marcados = this._getProblemasMarcados();
        if (!marcados.length) {
          if (typeof Toast !== 'undefined') Toast.show('Marca al menos un trabajo o servicio', 'warning', 2200);
          return;
        }
        const okModal = await this.abrirModalDetalleReparacion(marcados);
        if (!okModal) return;
      }

            if (this.service === 'accesorios') {
        const elegidosAcc = [];
        const selfAcc = this;
        Object.keys(this.accesorios || {}).forEach(function (varId) {
          const qty = parseInt(selfAcc.accesorios[varId], 10) || 0;
          if (qty <= 0) return;
          let famLabel = '';
          let varLabel = varId;
          ((window.SOPORTE_CONFIG && window.SOPORTE_CONFIG.catalogoAccesorios) || []).forEach(function (cat) {
            (cat.families || []).forEach(function (fam) {
              const found = (fam.variants || []).find(function (v) { return v.id === varId; });
              if (found) {
                famLabel = fam.label;
                varLabel = found.label;
              }
            });
          });
          elegidosAcc.push({
            id: varId,
            label: famLabel ? (famLabel + ' · ' + varLabel) : varLabel,
            qty: qty
          });
        });
        if (!elegidosAcc.length) {
          if (typeof Toast !== 'undefined') Toast.show('Selecciona al menos un producto o repuesto', 'warning', 2400);
          return;
        }
        if (typeof this.abrirModalDetalleAccesorios === 'function') {
          try {
            const okAccModal = await this.abrirModalDetalleAccesorios(elegidosAcc);
            if (!okAccModal) return;
          } catch (errAcc) {
            console.error('[JCDC Accesorios Modal]', errAcc);
          }
        } else {
          console.warn('[JCDC Accesorios Modal] Método abrirModalDetalleAccesorios no está dentro de QuoteWizard');
        }

      }

      if (!esRep && this.service !== 'accesorios') {
        const selfNext = this;
        const cfgStd = this.services[this.service] || {};
        const fieldsStd = cfgStd.fields || [];
        const tieneBase = (cfgStd.base || 0) > 0;
        const totalSeleccionado = fieldsStd.reduce(function (sum, f) {
          return sum + (parseInt(selfNext.values[f.id], 10) || 0);
        }, 0);
        const calcStd = this.calculate();

        const esCabNext = /cableado|estructurado|utp|cat6|fibra/i.test(String(this.service || '')) || /cableado estructurado/i.test(String(cfgStd.label || ''));
        if (esCabNext && totalSeleccionado <= 0) {
          if (typeof Toast !== 'undefined') Toast.show('Indica al menos 1 punto, patch panel o tramo para cableado estructurado', 'warning', 2600);
          const firstField = document.querySelector('.quote-field');
          if (firstField) firstField.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }

        const esWifiNext = /wifi|wlan|wireless/i.test(String(this.service || '')) || /wifi/i.test(String(cfgStd.label || ''));
        if (esWifiNext && totalSeleccionado <= 0) {
          if (typeof Toast !== 'undefined') Toast.show('Indica al menos 1 AP, SSID o planta para el diseño WiFi', 'warning', 2600);
          const firstField = document.querySelector('.quote-field');
          if (firstField) firstField.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }

        if (this.service === 'training') {
          const estVal = parseInt(this.values.students || this.values.estudiantes || 0, 10) || 0;
          const hrsVal = parseInt(this.values.hours || this.values.horas || 0, 10) || 0;
          const tieneCampoEst = fieldsStd.some(function (f) { return f.id === 'students' || f.id === 'estudiantes'; });
          const tieneCampoHrs = fieldsStd.some(function (f) { return f.id === 'hours' || f.id === 'horas'; });
          if ((tieneCampoEst && estVal <= 0) || (tieneCampoHrs && hrsVal <= 0) || (!tieneCampoEst && !tieneCampoHrs && totalSeleccionado <= 0)) {
            if (typeof Toast !== 'undefined') Toast.show('Indica al menos 1 estudiante y 1 hora para la capacitación', 'warning', 2600);
            const firstField = document.querySelector('.quote-field');
            if (firstField) firstField.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
          }
        }
                const esCctvNext = /cctv/i.test(String(this.service || '')) || /cctv/i.test(String(cfgStd.label || ''));
        if (esCctvNext) {
          const campoCam = fieldsStd.find(function (f) { return /cam/i.test(f.id) || /c[aá]mara/i.test(f.label || ''); });
          const cantCam = campoCam ? (parseInt(this.values[campoCam.id], 10) || 0) : totalSeleccionado;
          if (cantCam <= 0) {
            if (typeof Toast !== 'undefined') Toast.show('Indica al menos 1 cámara IP para continuar', 'warning', 2600);
            const firstField = document.querySelector('.quote-field');
            if (firstField) firstField.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
          }
        }
        const esWebNext = /web/i.test(String(this.service || '')) || /web/i.test(String(cfgStd.label || ''));
        if (esWebNext) {
          const campoPag = fieldsStd.find(function (f) { return /pag|pantalla/i.test(f.id) || /p[aá]gina|pantalla/i.test(f.label || ''); });
          const cantPag = campoPag ? (parseInt(this.values[campoPag.id], 10) || 0) : totalSeleccionado;
          if (cantPag <= 0) {
            if (typeof Toast !== 'undefined') Toast.show('Indica al menos 1 página o pantalla para continuar', 'warning', 2600);
            const firstField = document.querySelector('.quote-field');
            if (firstField) firstField.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
          }
        }
        if (this.service === 'red' && totalSeleccionado <= 0) {
          if (typeof Toast !== 'undefined') Toast.show('Indica al menos 1 usuario, sucursal o equipo de red', 'warning', 2600);
          const firstField = document.querySelector('.quote-field');
          if (firstField) firstField.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
                if (this.service === 'audit' && totalSeleccionado <= 0) {
          if (typeof Toast !== 'undefined') Toast.show('Indica al menos 1 activo, servidor o alcance a auditar', 'warning', 2600);
          const firstField = document.querySelector('.quote-field');
          if (firstField) firstField.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
        const esFwNext = /firewall|pfsense|forti/i.test(String(this.service || '')) || /firewall/i.test(String(cfgStd.label || ''));
        if (esFwNext && totalSeleccionado <= 0) {
          if (typeof Toast !== 'undefined') Toast.show('Indica al menos 1 firewall, regla o módulo a configurar', 'warning', 2600);
          const firstField = document.querySelector('.quote-field');
          if (firstField) firstField.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
                const esVpnNext = /vpn/i.test(String(this.service || '')) || /vpn/i.test(String(cfgStd.label || ''));
        if (esVpnNext && totalSeleccionado <= 0) {
          if (typeof Toast !== 'undefined') Toast.show('Indica al menos 1 túnel, usuario remoto o grupo VPN', 'warning', 2600);
          const firstField = document.querySelector('.quote-field');
          if (firstField) firstField.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
                const esPentestNext = /pentest/i.test(String(this.service || '')) || /pentest/i.test(String(cfgStd.label || ''));
        if (esPentestNext && totalSeleccionado <= 0) {
          if (typeof Toast !== 'undefined') Toast.show('Indica al menos 1 host, aplicación o ronda de pentesting', 'warning', 2600);
          const firstField = document.querySelector('.quote-field');
          if (firstField) firstField.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }


        if ((!tieneBase && fieldsStd.length > 0 && totalSeleccionado <= 0) || !calcStd || (calcStd.total || 0) <= 0) {
          if (typeof Toast !== 'undefined') Toast.show('Selecciona al menos una cantidad mayor a 0 en el alcance', 'warning', 2600);
          const firstField = document.querySelector('.quote-field');
          if (firstField) firstField.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }

      }


    }


    if (this.currentStep === 3) {
      const confirmado = await this._confirmarGeneracion();
      if (!confirmado) return;
      await this._generarTodo();
    }

    this.currentStep++;
    if (this.currentStep === 4) this.renderSummary();
    this.renderStepIndicator();
    this.updateNextBtn();
    this.scrollTop();

    // ✅ Actualizar total estimado según el paso actual
    if (this.currentStep === 3) {
      const self = this;
      setTimeout(function () { self._updateExtrasTotal(); }, 50);
    }
  },

  prev() {
    if (this.currentStep <= 1 || this.currentStep === this.maxStep) return;
    this.currentStep--;
    this.renderStepIndicator();
    this.updateNextBtn();
    this.scrollTop();
  },

  scrollTop() {
    const wizard = this.els.wizard;
    const offset = 90;
    const top = wizard.getBoundingClientRect().top + window.pageYOffset - offset;
    window.scrollTo({ top: top, behavior: 'smooth' });
  },

  renderFields() {
    const cfg = this.services[this.service];
    if (!cfg) return;
    this.els.scopeTitle.textContent = 'Alcance · ' + cfg.label;

    this._svcInjectStyles();

    if (this.service === 'support' && cfg.fields && !cfg._jcdcSupportEnhanced) {
      cfg._jcdcSupportEnhanced = true;
      const extrasSoporte = [
        { id: 'servidores', label: 'Servidores / NAS administrados', hint: 'Monitoreo, actualizaciones y respaldo de servidores físicos o virtuales', unit: 25, unitLabel: '$25 por servidor/mes', min: 0, max: 20, default: 0 },
        { id: 'sedes', label: 'Sedes o sucursales adicionales', hint: 'Enlace VPN, router principal y red WiFi por oficina extra', unit: 20, unitLabel: '$20 por sede/mes', min: 0, max: 10, default: 0 },
        { id: 'visitas_mes', label: 'Visitas presenciales programadas / mes', hint: 'Mantenimiento preventivo en sitio dentro del horario laboral', unit: 15, unitLabel: '$15 por visita/mes', min: 0, max: 12, default: 0 },
        { id: 'guardia_ext', label: 'Cobertura extendida / fines de semana (bloques)', hint: 'Atención prioritaria fuera de horario laboral (4 horas por bloque al mes)', unit: 25, unitLabel: '$25 por bloque/mes', min: 0, max: 8, default: 0 }
      ];
      extrasSoporte.forEach(function (ef) {
        if (!cfg.fields.some(function (f) { return f.id === ef.id; })) {
          cfg.fields.push(ef);
          if (this.values[ef.id] === undefined) this.values[ef.id] = ef.default;
        }
      }.bind(this));
    }
    if (this.service === 'training' && cfg.fields && !cfg._jcdcTrainingEnhanced) {
      cfg._jcdcTrainingEnhanced = true;
      const extrasCurso = [
        { id: 'laboratorios', label: 'Laboratorios prácticos guiados', hint: 'Topologías en Packet Tracer, GNS3, máquinas virtuales o práctica en equipos', unit: 18, unitLabel: '$18 por laboratorio', min: 0, max: 20, default: 0 },
        { id: 'evaluaciones', label: 'Evaluaciones prácticas y revisión', hint: 'Exámenes teóricos/prácticos con calificación y retroalimentación individual', unit: 10, unitLabel: '$10 por evaluación', min: 0, max: 12, default: 0 }
      ];
      extrasCurso.forEach(function (ef) {
        if (!cfg.fields.some(function (f) { return f.id === ef.id; })) {
          cfg.fields.push(ef);
          if (this.values[ef.id] === undefined) this.values[ef.id] = 0;
        }
      }.bind(this));
    }
    const esCctvIp = /cctv/i.test(String(this.service || '')) || /cctv/i.test(String(cfg.label || ''));
    if (esCctvIp && cfg.fields && !cfg._jcdcCctvEnhanced) {
      cfg._jcdcCctvEnhanced = true;
      cfg.baseLabel = 'Base (cableado inicial + configuración NVR · mano de obra)';
      const extrasCctv = [
        { id: 'tiradas_utp_cctv', label: 'Canalización / tubería EMT o PVC adicional (tramo de 3 m)', hint: 'Mano de obra y fijación para exteriores o recorridos mayores a 20 m por cámara', unit: 15, unitLabel: '$15 por tramo', min: 0, max: 30, default: 0 },
        { id: 'caja_estanca_cctv', label: 'Caja de paso estanca impermeable (por cámara exterior)', hint: 'Sellado de conectores RJ45 contra lluvia, humedad y polvo', unit: 12, unitLabel: '$12 por caja', min: 0, max: 24, default: 0 },
        { id: 'altura_cctv', label: 'Montaje en altura (más de 3.5 m · fachada o poste)', hint: 'Trabajo adicional con escalera extensible y anclaje reforzado por punto', unit: 20, unitLabel: '$20 por punto', min: 0, max: 16, default: 0 },
        { id: 'switch_poe_cctv', label: 'Switch PoE / inyector PoE configurado', hint: 'Integración energética y segmentación VLAN dedicada para cámaras IP', unit: 20, unitLabel: '$20 por equipo', min: 0, max: 8, default: 0 },
        { id: 'disco_nvr_cctv', label: 'Instalación y formateo de disco NVR (WD Purple / SkyHawk)', hint: 'Mano de obra: montaje, grabación continua, detección de movimiento y retención (disco aparte)', unit: 15, unitLabel: '$15 por disco', min: 0, max: 6, default: 0 },
        { id: 'app_usuarios_cctv', label: 'Configuración de vista remota en celulares / PC adicionales', hint: 'Alta de usuarios con permisos limitados en app móvil o cliente de escritorio', unit: 10, unitLabel: '$10 por equipo', min: 0, max: 15, default: 0 }
      ];
      extrasCctv.forEach(function (ef) {
        if (!cfg.fields.some(function (f) { return f.id === ef.id; })) {
          cfg.fields.push(ef);
          if (this.values[ef.id] === undefined) this.values[ef.id] = 0;
        }
      }.bind(this));
    }

    const esWeb = /web/i.test(String(this.service || '')) || /web/i.test(String(cfg.label || ''));
    if (esWeb && cfg.fields && !cfg._jcdcWebEnhanced) {
      cfg._jcdcWebEnhanced = true;
      cfg.baseLabel = 'Setup base (configuración inicial + despliegue + SSL · hosting/dominio según plan)';
      cfg.fields.forEach(function (f) {
        if (/revisi/i.test(f.id) || /revisi/i.test(f.label || '')) {
          f.unit = 35;
          f.unitLabel = '$35 por ronda';
        }
      });
      const extrasWeb = [
        { id: 'seo_analitica_web', label: 'SEO técnico inicial y analítica', hint: 'Metadatos, sitemap, Google Search Console y Google Analytics', unit: 40, unitLabel: '$40 pago único', min: 0, max: 3, default: 0 },
        { id: 'correos_dominio_web', label: 'Configuración de correos corporativos', hint: 'Cuentas con dominio propio y registros SPF, DKIM y DMARC', unit: 10, unitLabel: '$10 por buzón', min: 0, max: 30, default: 0 },
        { id: 'carga_contenido_web', label: 'Carga y optimización de contenido / catálogo', hint: 'Subida y compresión de imágenes, textos o productos (bloques de 10 ítems)', unit: 20, unitLabel: '$20 por bloque', min: 0, max: 20, default: 0 }
      ];
      extrasWeb.forEach(function (ef) {
        if (!cfg.fields.some(function (f) { return f.id === ef.id; })) {
          cfg.fields.push(ef);
          if (this.values[ef.id] === undefined) this.values[ef.id] = 0;
        }
      }.bind(this));
    }
    if (cfg._jcdcExclusivo && cfg.fields && !cfg._jcdcOficinaEnhanced) {
      cfg._jcdcOficinaEnhanced = true;
      cfg.include = [
        'Instalación física y puesta en marcha de PCs o laptops (nuevos o trasladados)',
        'Instalación y configuración de Office y programas base (licencia aparte)',
        'Conexión y prueba de impresoras y escáneres (USB, Wi-Fi o red)',
        'Tendido, ponchado y prueba de puntos / cables de red local',
        'Verificación de internet, red local y entrega operativa'
      ];
      cfg.fields = cfg.fields.filter(function (f) {
        return f.id !== 'router_carpetas_oficina' || !cfg.fields.some(function (o) {
          return o.id !== 'router_carpetas_oficina' && /router|wifi/i.test(o.label || '');
        });
      });
      cfg.fields.forEach(function (f) {
        if (/pc|laptop|equipo/i.test(f.label || '')) {
          f.hint = 'Equipos nuevos o reubicados tras mudanza de oficina';
        } else if (/office/i.test(f.label || '')) {
          f.hint = 'Mano de obra de instalación y configuración (licencia aparte)';
        }
      });
      const extrasOficina = [
        { id: 'router_carpetas_oficina', label: 'Router / WiFi y carpetas compartidas en red', hint: 'Configuración de red de oficina, usuarios y recursos compartidos', unit: 20, unitLabel: '$20 por oficina', min: 0, max: 6, default: 0 },
        { id: 'escaner_red_oficina', label: 'Escáner en red hacia PC / carpeta compartida', hint: 'Configuración de escaneo directo (SMB o correo) por multifuncional', unit: 10, unitLabel: '$10 por equipo', min: 0, max: 10, default: 0 },
        { id: 'migracion_datos_oficina', label: 'Migración de archivos y perfiles de usuario', hint: 'Copia de documentos, escritorio y correo desde equipo anterior', unit: 15, unitLabel: '$15 por equipo', min: 0, max: 30, default: 0 },
        { id: 'ups_estacion_oficina', label: 'Conexión y prueba de UPS / regleta por estación', hint: 'Respaldo eléctrico y prueba de encendido en cada escritorio', unit: 6, unitLabel: '$6 por estación', min: 0, max: 30, default: 0 },
        { id: 'etiquetado_estacion_oficina', label: 'Etiquetado y ordenamiento de cables por escritorio', hint: 'Amarre con velcro e identificación de cables de red, video y corriente', unit: 5, unitLabel: '$5 por escritorio', min: 0, max: 30, default: 0 }
      ];

      extrasOficina.forEach(function (ef) {
        if (!cfg.fields.some(function (f) { return f.id === ef.id; })) {
          cfg.fields.push(ef);
          if (this.values[ef.id] === undefined) this.values[ef.id] = 0;
        }
      }.bind(this));
    }
    if (this.service === 'red' && cfg.fields && !cfg._jcdcRedEnhanced) {
      cfg._jcdcRedEnhanced = true;
      cfg.baseLabel = 'Base de diseño + configuración lógica (equipos físicos aparte)';
      const extrasRed = [
        { id: 'switches_red', label: 'Switches administrables / Core a configurar', hint: 'Trunks 802.1Q, STP/RSTP, LACP, seguridad de puertos y gestión', unit: 40, unitLabel: '$40 por switch', min: 0, max: 20, default: 0 },
        { id: 'vlans_red', label: 'Segmentos VLAN y reglas inter-VLAN / ACL', hint: 'Separación lógica para administración, usuarios, voz, invitados y CCTV', unit: 15, unitLabel: '$15 por VLAN', min: 0, max: 24, default: 0 },
        { id: 'routing_wan_red', label: 'Enrutamiento dinámico / doble WAN con failover', hint: 'OSPF/BGP, balanceo de carga o conmutación automática entre ISPs', unit: 35, unitLabel: '$35 por enlace/router', min: 0, max: 8, default: 0 }
      ];
      extrasRed.forEach(function (ef) {
        if (!cfg.fields.some(function (f) { return f.id === ef.id; })) {
          cfg.fields.push(ef);
          if (this.values[ef.id] === undefined) this.values[ef.id] = 0;
        }
      }.bind(this));
    }
    if (this.service === 'audit' && cfg.fields && !cfg._jcdcAuditEnhanced) {
      cfg._jcdcAuditEnhanced = true;
      cfg.baseLabel = 'Base de auditoría (levantamiento, análisis inicial y matriz de riesgos)';
      const extrasAudit = [
        { id: 'servidores_audit', label: 'Servidores / equipos críticos a auditar', hint: 'Revisión de puertos, servicios expuestos, parches, permisos y hardening', unit: 30, unitLabel: '$30 por servidor', min: 0, max: 25, default: 0 },
        { id: 'politicas_ad_audit', label: 'Auditoría de Active Directory / cuentas y accesos', hint: 'Privilegios administrativos, contraseñas, MFA y cuentas inactivas', unit: 25, unitLabel: '$25 por dominio/sede', min: 0, max: 10, default: 0 },
        { id: 'retest_audit', label: 'Re-evaluación posterior a correcciones (retest)', hint: 'Verificación técnica tras aplicar parches y endurecimiento', unit: 35, unitLabel: '$35 por ronda', min: 0, max: 4, default: 0 }
      ];
      extrasAudit.forEach(function (ef) {
        if (!cfg.fields.some(function (f) { return f.id === ef.id; })) {
          cfg.fields.push(ef);
          if (this.values[ef.id] === undefined) this.values[ef.id] = 0;
        }
      }.bind(this));
    }
    const esFirewall = /firewall|pfsense|forti/i.test(String(this.service || '')) || /firewall/i.test(String(cfg.label || ''));
    if (esFirewall && cfg.fields && !cfg._jcdcFirewallEnhanced) {
      cfg._jcdcFirewallEnhanced = true;
      cfg.baseLabel = 'Base de despliegue y endurecimiento de firewall (equipo y licencias aparte)';
      const extrasFirewall = [
        { id: 'reglas_nat_fw', label: 'Bloques de reglas firewall / NAT / port forwarding', hint: 'Políticas por zona (LAN, WAN, DMZ, invitados) en bloques de 10 reglas', unit: 20, unitLabel: '$20 por bloque', min: 0, max: 20, default: 0 },
        { id: 'utm_ips_fw', label: 'Perfiles de filtrado web, IPS/IDS y control de aplicaciones', hint: 'Activación y ajuste de políticas de seguridad perimetral (requiere licencia UTM)', unit: 30, unitLabel: '$30 por perfil/zona', min: 0, max: 10, default: 0 },
        { id: 'ha_wan_fw', label: 'Alta disponibilidad (HA) / multi-WAN con failover', hint: 'Clúster activo-pasivo o balanceo automático entre proveedores ISP', unit: 45, unitLabel: '$45 por par/enlace', min: 0, max: 6, default: 0 }
      ];
      extrasFirewall.forEach(function (ef) {
        if (!cfg.fields.some(function (f) { return f.id === ef.id; })) {
          cfg.fields.push(ef);
          if (this.values[ef.id] === undefined) this.values[ef.id] = 0;
        }
      }.bind(this));
    }
    const esVpn = /vpn/i.test(String(this.service || '')) || /vpn/i.test(String(cfg.label || ''));
    if (esVpn && cfg.fields && !cfg._jcdcVpnEnhanced) {
      cfg._jcdcVpnEnhanced = true;
      cfg.baseLabel = 'Base de arquitectura VPN, cifrado y endurecimiento (equipos aparte)';
      const extrasVpn = [
        { id: 'tuneles_s2s_vpn', label: 'Túneles Site-to-Site entre sedes o nube', hint: 'IPsec / WireGuard con rutas estáticas o dinámicas y reconexión automática', unit: 35, unitLabel: '$35 por túnel', min: 0, max: 15, default: 0 },
        { id: 'usuarios_remotos_vpn', label: 'Configuración adicional de doble factor (MFA / 2FA)', hint: 'Alta de app autenticadora y certificado individual por usuario remoto', unit: 8, unitLabel: '$8 por usuario', min: 0, max: 60, default: 0 },
        { id: 'politicas_acceso_vpn', label: 'Reglas de segmentación por grupo / recurso interno', hint: 'Restricción para que cada usuario acceda solo a sus servidores o VLANs', unit: 20, unitLabel: '$20 por grupo', min: 0, max: 12, default: 0 }
      ];
      extrasVpn.forEach(function (ef) {
        if (!cfg.fields.some(function (f) { return f.id === ef.id; })) {
          cfg.fields.push(ef);
          if (this.values[ef.id] === undefined) this.values[ef.id] = 0;
        }
      }.bind(this));
    }

    const esWifi = /wifi|wlan|wireless/i.test(String(this.service || '')) || /wifi/i.test(String(cfg.label || ''));
    if (esWifi && cfg.fields && !cfg._jcdcWifiEnhanced) {
      cfg._jcdcWifiEnhanced = true;
      cfg.baseLabel = 'Base de estudio RF, planificación de canales y diseño WiFi (APs aparte)';
      const extrasWifi = [
        { id: 'aps_wifi', label: 'APs ya existentes a adoptar y recalibrar', hint: 'Solo equipos ya montados: ajuste de potencia TX, canales 2.4/5/6 GHz y roaming', unit: 20, unitLabel: '$20 por AP', min: 0, max: 40, default: 0 },
        { id: 'ssids_wifi', label: 'Redes SSID segmentadas / portal cautivo invitados', hint: 'Separación por VLAN (corporativo, invitados, IoT) y límite de ancho de banda', unit: 15, unitLabel: '$15 por SSID', min: 0, max: 8, default: 0 },
        { id: 'heatmap_pisos_wifi', label: 'Levantamiento RF y mapa de calor por planta / área', hint: 'Medición de cobertura, zonas muertas e interferencias por piso o nave', unit: 35, unitLabel: '$35 por planta', min: 0, max: 12, default: 0 }
      ];
      extrasWifi.forEach(function (ef) {
        if (!cfg.fields.some(function (f) { return f.id === ef.id; })) {
          cfg.fields.push(ef);
          if (this.values[ef.id] === undefined) this.values[ef.id] = 0;
        }
      }.bind(this));
    }
    const esCableado = /cableado|estructurado|utp|cat6|fibra/i.test(String(this.service || '')) || /cableado estructurado/i.test(String(cfg.label || ''));
    if (esCableado && cfg.fields && !cfg._jcdcCableadoEnhanced) {
      cfg._jcdcCableadoEnhanced = true;
      cfg.baseLabel = 'Base de levantamiento, plano de rutas y pruebas de continuidad (materiales aparte)';
      const extrasCableado = [
        { id: 'patch_panel_cableado', label: 'Terminación de Patch Panel 24 puertos + peinado', hint: 'Ponchado trasero 110, organización con velcro y etiquetado numerado', unit: 45, unitLabel: '$45 por panel', min: 0, max: 12, default: 0 },
        { id: 'certificacion_punto_cableado', label: 'Prueba y etiquetado certificado por punto Cat6 / Cat6A', hint: 'Mapeo de pares, continuidad, longitud y reporte individual por nodo', unit: 6, unitLabel: '$6 por punto', min: 0, max: 120, default: 0 },
        { id: 'canaleta_tuberia_cableado', label: 'Canaleta plástica o tubería EMT instalada (tramos de 3 m)', hint: 'Mano de obra de fijación en pared o techo (material según metraje)', unit: 14, unitLabel: '$14 por tramo', min: 0, max: 60, default: 0 }
      ];
      extrasCableado.forEach(function (ef) {
        if (!cfg.fields.some(function (f) { return f.id === ef.id; })) {
          cfg.fields.push(ef);
          if (this.values[ef.id] === undefined) this.values[ef.id] = 0;
        }
      }.bind(this));
    }

    const esPentest = /pentest/i.test(String(this.service || '')) || /pentest/i.test(String(cfg.label || ''));
    if (esPentest && cfg.fields && !cfg._jcdcPentestEnhanced) {
      cfg._jcdcPentestEnhanced = true;
      cfg.baseLabel = 'Base de reconocimiento, plan de pruebas autorizado y reporte de hallazgos';
      const extrasPentest = [
        { id: 'ips_externas_pentest', label: 'IPs públicas / hosts externos a evaluar', hint: 'Enumeración de puertos, servicios expuestos y explotación controlada', unit: 35, unitLabel: '$35 por host', min: 0, max: 30, default: 0 },
        { id: 'apps_web_api_pentest', label: 'Aplicaciones web o APIs dentro del alcance', hint: 'Pruebas OWASP Top 10, autenticación, sesiones y control de acceso', unit: 65, unitLabel: '$65 por app/API', min: 0, max: 10, default: 0 },
        { id: 'retest_pentest', label: 'Ronda de retest tras remediación', hint: 'Validación técnica de vulnerabilidades corregidas y cierre de hallazgos', unit: 40, unitLabel: '$40 por ronda', min: 0, max: 4, default: 0 }
      ];
      extrasPentest.forEach(function (ef) {
        if (!cfg.fields.some(function (f) { return f.id === ef.id; })) {
          cfg.fields.push(ef);
          if (this.values[ef.id] === undefined) this.values[ef.id] = 0;
        }
      }.bind(this));
    }

    let html = '';

    html += this._renderDocTypeBlock();
    html += this._renderClienteBlock();


    if (cfg.include && cfg.include.length) {

      html += '<div class="rep-block">';
      html += '  <h4 class="rep-block__title"><i class="fa-solid fa-circle-check"></i> QUÉ INCLUYE ESTE SERVICIO</h4>';
      html += '  <ul class="svc-include-list">';
      cfg.include.forEach(function (item) {
        html += '<li><i class="fa-solid fa-check"></i> ' + item + '</li>';
      });
      html += '  </ul>';
      html += '</div>';
    }

    if (cfg.fields && cfg.fields.length) {
      html += '<div class="rep-block">';
      html += '  <h4 class="rep-block__title"><i class="fa-solid fa-sliders"></i> AJUSTA EL ALCANCE</h4>';
      html += '  <p class="rep-block__hint">Ajusta las cantidades con los controles. El total se recalcula en vivo.</p>';
      if ((cfg.base || 0) > 0) {
        const baseVisibleDOP = Math.round(cfg.base * this.RATE_DOP);
        html += '  <div class="quote-field" style="margin-top:12px;">';
        html += '    <div class="quote-field__head">';
        html += '      <span class="quote-field__label">' + (cfg.baseLabel || 'Tarifa base obligatoria del servicio') + '</span>';
        html += '      <span class="quote-field__rate">RD$' + baseVisibleDOP.toLocaleString('es-DO') + '</span>';
        html += '    </div>';
        html += '    <div class="svc-field-hint">Cargo fijo incluido automáticamente en este servicio.</div>';
        html += '  </div>';
      }
      const _rateDOP = this.RATE_DOP;
      cfg.fields.forEach(function (f) {
        const val = parseInt(this.values[f.id], 10) || 0;
        this.values[f.id] = val;
        const _unitDOP = Math.round((f.unit || 0) * _rateDOP);
        const _sufijo = (f.unitLabel || '').replace(/^\$[\d.]+\s*/, '');
        const _unitLabelDOP = 'RD$' + _unitDOP.toLocaleString('es-DO') + (_sufijo ? ' ' + _sufijo : '');
        html += '<div class="quote-field" data-field="' + f.id + '" style="margin-top:12px;">';
        html += '  <div class="quote-field__head">';
        html += '    <span class="quote-field__label">' + f.label + '</span>';
        html += '    <span class="quote-field__rate">' + _unitLabelDOP + '</span>';
        html += '  </div>';
        if (f.hint) {
          html += '  <div class="svc-field-hint">' + f.hint + '</div>';
        }
        html += '  <div class="quote-field__row">';
        html += '    <button type="button" class="quote-step-btn" data-step-btn="' + f.id + '" data-dir="-1" aria-label="Disminuir">−</button>';
        html += '    <input type="range" class="quote-range" min="0" max="' + f.max + '" step="1" value="' + val + '" data-field-slider="' + f.id + '" data-min="0" data-max="' + f.max + '">';
        html += '    <span class="quote-field__val" data-field-val="' + f.id + '">' + val + '</span>';
        html += '    <button type="button" class="quote-step-btn" data-step-btn="' + f.id + '" data-dir="1" aria-label="Aumentar">+</button>';
        html += '  </div>';
        html += '</div>';
      }.bind(this));
      html += '</div>';
    }

    html += this._renderGarantiaBlock();
    html += this._renderValidezBlock();
    html += this._renderObservacionesBlock();

    html += '<div class="rep-total" id="stdTotal">';
    html += '  <span class="rep-total__label">TOTAL ESTIMADO:</span>';
    html += '  <span class="rep-total__value" id="stdTotalValue">RD$0</span>';
    html += '</div>';
    html += '<div class="svc-total-breakdown" id="stdTotalBreakdown"></div>';

    this.els.fields.innerHTML = html;

    const self = this;
    this.els.fields.querySelectorAll('[data-field-slider]').forEach(function (slider) {
      const id = slider.dataset.fieldSlider;
      const valEl = self.els.fields.querySelector('[data-field-val="' + id + '"]');
      slider.addEventListener('input', function () {
        self.values[id] = parseInt(slider.value, 10);
        if (valEl) valEl.textContent = slider.value;
        self._updateStdTotal();
      });
    });

    this.els.fields.querySelectorAll('[data-step-btn]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const id = btn.dataset.stepBtn;
        const dir = parseInt(btn.dataset.dir, 10);
        const slider = self.els.fields.querySelector('[data-field-slider="' + id + '"]');
        if (!slider) return;
        const min = parseInt(slider.dataset.min, 10);
        const max = parseInt(slider.dataset.max, 10);
        let current = parseInt(slider.value, 10) || 0;
        let next = current + dir;
        if (next < min) next = min;
        if (next > max) next = max;
        slider.value = next;
        self.values[id] = next;
        const valEl = self.els.fields.querySelector('[data-field-val="' + id + '"]');
        if (valEl) valEl.textContent = next;
        self._updateStdTotal();
      });
    });

    this._attachGarantiaHandlers();
    this._attachValidezHandlers();
    this._updateStdTotal();
  },

  _generarNumeroDocumento() {
    const doc = this.documento;
    const prefijo = (doc.tipoDoc === 'factura') ? 'FAC' : 'COT';

    if (doc.numero && doc.numero.indexOf(prefijo + '-') === 0) {
      return doc.numero;
    }

    const now = new Date();
    const ymd = now.getFullYear()
      + String(now.getMonth() + 1).padStart(2, '0')
      + String(now.getDate()).padStart(2, '0');

    let contador = 1;
    try {
      const counters = JSON.parse(localStorage.getItem('jcdc_doc_counter') || '{}');
      contador = (counters[ymd] || 0) + 1;
      counters[ymd] = contador;
      localStorage.setItem('jcdc_doc_counter', JSON.stringify(counters));
    } catch (e) {
      contador = Math.floor(Math.random() * 900) + 100;
    }

    doc.numero = prefijo + '-' + ymd + '-' + String(contador).padStart(3, '0');
    doc.fechaEmision = now.toISOString().slice(0, 10);
    doc.timestamp = now.getTime();
    return doc.numero;
  },

  _renderDocTypeBlock() {
    const self = this;
    const doc = this.documento;
    const esAdmin = (this._tipoAcceso === 'admin' || this.facturaUnlocked);
    const esCot = doc.tipoDoc === 'cotizacion';
    const esFac = doc.tipoDoc === 'factura';

    let html = '<div class="rep-doc-type" id="repDocType">';

    html += '<button type="button" class="rep-doc-btn' + (esCot ? ' active' : '') + '" data-tipodoc="cotizacion">';
    html += '  <i class="fa-solid fa-file-invoice"></i> COTIZACIÓN';
    html += '  <small>Documento informativo · válido ' + this.diasValidez + ' días</small>';
    html += '</button>';

    html += '<button type="button" class="rep-doc-btn' + (esFac ? ' active' : '') + (esAdmin ? ' rep-doc-btn--admin' : ' rep-doc-btn--locked') + '" data-tipodoc="factura">';
    html += '  <i class="fa-solid fa-file-invoice-dollar"></i> FACTURA ';
    if (esAdmin) {
      html += '  <span class="rep-lock-badge rep-lock-badge--admin"><i class="fa-solid fa-user-shield"></i> ADMIN</span>';
      html += '  <small>Acceso autorizado · puedes facturar</small>';
    } else {
      html += '  <span class="rep-lock-badge"><i class="fa-solid fa-lock"></i> PRIVADO</span>';
      html += '  <small>Requiere contraseña · solo personal autorizado</small>';
    }
    html += '</button>';
    html += '</div>';

    html += '<div class="rep-estado" id="repEstadoWrap" style="display:' + (esFac ? 'block' : 'none') + ';">';
    html += '  <label class="rep-estado__label">Estado de la factura:</label>';
    html += '  <div class="rep-estado__opts">';
    html += '    <button type="button" class="rep-estado-btn' + (doc.estado === 'pagada' ? ' active' : '') + '" data-estado="pagada"><i class="fa-solid fa-circle-check"></i> PAGADA</button>';
    html += '    <button type="button" class="rep-estado-btn' + (doc.estado === 'no-pagada' ? ' active' : '') + '" data-estado="no-pagada"><i class="fa-solid fa-circle-xmark"></i> NO PAGADA</button>';
    html += '  </div>';
    html += '</div>';

    setTimeout(function () {
      document.querySelectorAll('#repDocType .rep-doc-btn').forEach(function (btn) {
        btn.addEventListener('click', async function () {
          const tipo = btn.dataset.tipodoc;
          if (tipo === 'cotizacion') {
            self.cotizacionUnlocked = true;
          }
          if (tipo === 'factura') {
            if (self._tipoAcceso === 'admin' || self.facturaUnlocked) {
              // ya autorizado
            } else if (self._tipoAcceso === 'client') {
              if (typeof Toast !== 'undefined') Toast.show('Factura solo para administrador', 'info', 2500);
              return;
            } else {
              const ok = await self.pedirPasswordFactura();
              if (!ok) return;
              self._tipoAcceso = 'admin';
            }
          }
          document.querySelectorAll('#repDocType .rep-doc-btn').forEach(function (b) {
            b.classList.remove('active');
            if (b.dataset.tipodoc === 'factura' && !self.facturaUnlocked) {
              b.classList.add('rep-doc-btn--locked');
              b.classList.remove('rep-doc-btn--admin');
            }
          });
          btn.classList.add('active');
          if (self.documento.tipoDoc !== tipo) {
            self.documento.numero = '';
            self.documento.codigoVC = '';
            self.documento.fechaEmision = '';
          }
          self.documento.tipoDoc = tipo;
          const estadoWrap = document.getElementById('repEstadoWrap');
          if (estadoWrap) estadoWrap.style.display = (tipo === 'factura') ? 'block' : 'none';
          const validezWrap = document.getElementById('repValidezWrap');
          if (validezWrap) {
            const esAdm = (self._tipoAcceso === 'admin' || self.facturaUnlocked);
            validezWrap.style.display = (tipo === 'cotizacion' && esAdm) ? 'block' : 'none';
          }
        });
      });
      document.querySelectorAll('#repEstadoWrap .rep-estado-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          document.querySelectorAll('#repEstadoWrap .rep-estado-btn').forEach(function (b) { b.classList.remove('active'); });
          btn.classList.add('active');
          self.documento.estado = btn.dataset.estado;
        });
      });
    }, 0);

    return html;
  },

  _renderClienteBlock() {
    const cli = this.documento.cliente;
    let html = '<div class="rep-block">';
    html += '  <h4 class="rep-block__title"><i class="fa-solid fa-user"></i> Datos del cliente</h4>';
    html += '  <div class="rep-grid-2">';
    html += '    <div class="tool-field"><label for="genClienteNombre">Nombre completo *</label>';
    html += '      <input type="text" id="genClienteNombre" class="tool-input" placeholder="Ej: Juan Pérez" value="' + (cli.nombre || '') + '"></div>';
    html += '    <div class="tool-field"><label for="genClienteCedula">Cédula / RNC</label>';
    html += '      <input type="text" id="genClienteCedula" class="tool-input" placeholder="000-0000000-0" value="' + (cli.cedula || '') + '"></div>';
    html += '    <div class="tool-field"><label for="genClienteTelefono">Teléfono *</label>';
    html += '      <input type="tel" id="genClienteTelefono" class="tool-input" placeholder="000-000-0000" value="' + (cli.telefono || '') + '"></div>';
    html += '    <div class="tool-field"><label for="genClienteEmail">Email *</label>';
    html += '      <input type="email" id="genClienteEmail" class="tool-input" placeholder="cliente@email.com" value="' + (cli.email || '') + '"></div>';
    html += '  </div>';
    html += '  <div class="tool-field" style="margin-top:var(--space-sm);"><label for="genClienteDireccion">Dirección *</label>';
    html += '    <input type="text" id="genClienteDireccion" class="tool-input" placeholder="Dirección" value="' + (cli.direccion || '') + '"></div>';
    html += '</div>';

    const self = this;
    setTimeout(function () {
      const map = { genClienteNombre: 'nombre', genClienteCedula: 'cedula', genClienteTelefono: 'telefono', genClienteEmail: 'email', genClienteDireccion: 'direccion' };
      Object.keys(map).forEach(function (id) {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener('input', function (e) { self.documento.cliente[map[id]] = e.target.value; });
      });
    }, 0);

    return html;
  },

  _renderObservacionesBlock() {
    const self = this;
    let html = '<div class="rep-block">';
    html += '  <h4 class="rep-block__title"><i class="fa-solid fa-comment"></i> Observaciones</h4>';
    html += '  <textarea id="genObservaciones" class="tool-input" rows="3" placeholder="Detalles, condiciones, notas...">' + (this.documento.observaciones || '') + '</textarea>';
    html += '</div>';
    setTimeout(function () {
      const el = document.getElementById('genObservaciones');
      if (el) el.addEventListener('input', function (e) { self.documento.observaciones = e.target.value; });
    }, 0);
    return html;
  },

  _renderGarantiaBlock() {
    const tramos = this.garantiaTramos;
    let html = '';
    const esCurso = (this.service === 'training');
    const esWebGar = /web/i.test(String(this.service || ''));
    const garTitulo = esCurso
      ? 'Soporte post-curso y consultas *'
      : (esWebGar ? 'Soporte y corrección de errores post-entrega *' : 'Garantía del servicio *');
    const garHint = esCurso
      ? 'Acompañamiento para dudas técnicas tras finalizar la capacitación. El porcentaje se suma al total.'
      : (esWebGar
        ? 'Cobertura para fallos técnicos y ajustes de estabilidad tras publicar el sitio. El porcentaje se suma al total.'
        : 'A mayor garantía, mayor cobertura. El porcentaje se suma al total.');
    html += '<div class="rep-block">';
    html += '  <h4 class="rep-block__title"><i class="fa-solid fa-shield-halved"></i> ' + garTitulo + '</h4>';
    html += '  <p class="rep-block__hint">' + garHint + '</p>';
    html += '  <div class="rep-garantia__opts">';
    tramos.forEach(function (t) {
      const active = (QuoteWizard.garantiaElegida && t.dias === QuoteWizard.garantiaSeleccionada) ? ' active' : '';
      const pctTxt = t.pct > 0 ? '<span class="pct">+' + Math.round(t.pct * 100) + '%</span>' : '';
      html += '<button type="button" class="rep-garantia-btn' + active + '" data-garantia="' + t.dias + '">';
      if (t.dias === 0) html += '<i class="fa-solid fa-ban"></i> ';
      html += t.label + ' ' + pctTxt;
      html += '</button>';
    });
    html += '  </div>';
    html += '</div>';
    return html;
  },

  _renderValidezBlock() {
    const cfg = window.SOPORTE_CONFIG || {};
    const opts = (cfg.documentos && cfg.documentos.cotizacionValidezOpciones) || [15, 30, 45, 60];
    const current = this.diasValidez;
    const show = (this.facturaUnlocked || this._tipoAcceso === 'admin');

    let html = '<div class="rep-block rep-validez" id="repValidezWrap" style="display:' + (show ? 'block' : 'none') + ';">';
    html += '  <h4 class="rep-block__title"><i class="fa-solid fa-calendar-check"></i> Validez de la cotización <span class="rep-validez__badge">SOLO ADMIN</span></h4>';
    html += '  <p class="rep-block__hint">Días que la cotización permanece vigente desde su emisión.</p>';
    html += '  <div class="rep-validez__opts">';
    opts.forEach(function (d) {
      const active = (d === current) ? ' active' : '';
      html += '<button type="button" class="rep-validez__btn' + active + '" data-validez="' + d + '">' + d + ' días</button>';
    });
    html += '  </div>';
    html += '</div>';
    return html;
  },

  _attachGarantiaHandlers() {
    const self = this;
    document.querySelectorAll('.rep-garantia-btn').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        const dias = parseInt(btn.dataset.garantia, 10) || 0;
        const esAdmin = !!(self.facturaUnlocked || self._tipoAcceso === 'admin');
        const tipoActual = (self.reparacion && self.reparacion.tipoDoc)
          || (self.documento && self.documento.tipoDoc)
          || 'cotizacion';
        const tramoObj = (self.garantiaTramos || []).find(function (t) { return t.dias === dias; });

        if (esAdmin && tipoActual === 'factura' && tramoObj && tramoObj.pct > 0 && typeof self.abrirModalGarantiaAdmin === 'function') {
          await self.abrirModalGarantiaAdmin(tramoObj);
        } else {
          self.cobrarGarantia = true;
          self.garantiaNota = '';
        }

        document.querySelectorAll('.rep-garantia-btn').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        self.garantiaElegida = true;
        self.garantiaSeleccionada = dias;
        if (self.reparacion) self.reparacion.garantia = dias;

        // ✅ ACTUALIZAR EL TOTAL VISUAL EN TIEMPO REAL
        if (self.service === 'reparacion') self.updateRepTotal();
        else if (self.service === 'accesorios') self._updateAccTotal();
        else self._updateStdTotal();
      });
    });
  },


  _attachValidezHandlers() {
    const self = this;
    document.querySelectorAll('.rep-validez__btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('.rep-validez__btn').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        const dias = parseInt(btn.dataset.validez, 10);
        self.diasValidez = dias;
        if (self.reparacion) {
          self.reparacion.diasValidez = dias;
          const nuevaVenc = new Date(new Date(self.reparacion.fechaEmision).getTime() + dias * 24 * 60 * 60 * 1000);
          self.reparacion.fechaVencimiento = nuevaVenc.toISOString().slice(0, 10);
        }
        const smallCot = document.querySelector('.rep-doc-btn[data-tipodoc="cotizacion"] small');
        if (smallCot) smallCot.textContent = 'Documento informativo · válido ' + dias + ' días';
      });
    });
  },

  // ============================================
  // RENDER · Accesorios y Repuestos
  // ============================================
  renderAccesoriosFields() {
    const cfg = window.SOPORTE_CONFIG;
    if (!cfg || !cfg.catalogoAccesorios) {
      this.els.fields.innerHTML = '<p style="text-align:center;color:var(--neon-red);">Error: falta el catálogo de accesorios.</p>';
      return;
    }

    this.els.scopeTitle.textContent = 'Selecciona los accesorios o repuestos';
    this._accInjectStyles();

    const self = this;
    const catActiva = this.accesoriosCatActiva || 'all';

    let html = '';

    const extraAccCats = [
      {
        cat: 'componentes',
        label: 'Componentes PC',
        icon: 'fa-memory',
        families: [
          {
            id: 'fam-ram-ddr4-ddr5',
            label: 'Memoria RAM (Laptop / Desktop)',
            variants: [
              { id: 'ram-ddr3-8gb', label: 'DDR3 8GB', precio: 1450 },
              { id: 'ram-ddr4-8gb', label: 'DDR4 8GB', precio: 1750 },
              { id: 'ram-ddr4-16gb', label: 'DDR4 16GB', precio: 3100 },
              { id: 'ram-ddr5-16gb', label: 'DDR5 16GB', precio: 4200 }
            ]
          },
          {
            id: 'fam-ssd-sata-nvme',
            label: 'Disco SSD (SATA / M.2 NVMe)',
            variants: [
              { id: 'ssd-sata-240gb', label: 'SATA 2.5" 240GB', precio: 1650 },
              { id: 'ssd-sata-480gb', label: 'SATA 2.5" 480GB', precio: 2650 },
              { id: 'ssd-nvme-500gb', label: 'M.2 NVMe 500GB', precio: 2950 },
              { id: 'ssd-nvme-1tb', label: 'M.2 NVMe 1TB', precio: 4950 }
            ]
          },
          {
            id: 'fam-pila-pasta',
            label: 'Pila CMOS / Pasta térmica',
            variants: [
              { id: 'pila-cr2032', label: 'Pila CMOS CR2032', precio: 200 },
              { id: 'pasta-termica-jeringa', label: 'Pasta térmica (jeringa)', precio: 450 }
            ]
          },
          {
            id: 'fam-fuente-cargador',
            label: 'Cargador laptop / Fuente PC',
            variants: [
              { id: 'cargador-laptop-65w', label: 'Cargador universal 65W', precio: 1550 },
              { id: 'cargador-laptop-90w', label: 'Cargador universal 90W', precio: 1950 },
              { id: 'fuente-pc-500w', label: 'Fuente ATX 500W', precio: 2450 },
              { id: 'fuente-pc-650w-80p', label: 'Fuente 650W 80+ Bronze', precio: 3900 }
            ]
          }
        ]
      },
      {
        cat: 'redes-energia',
        label: 'Redes / CCTV / Energía',
        icon: 'fa-network-wired',
        families: [
          {
            id: 'fam-conectores-red',
            label: 'Conectores RJ45 / Jack Cat6',
            variants: [
              { id: 'rj45-pack-10', label: 'Pack 10 plugs RJ45 Cat6', precio: 350 },
              { id: 'keystone-cat6-unidad', label: 'Jack Keystone Cat6 (c/u)', precio: 250 },
              { id: 'faceplate-doble', label: 'Placa de pared doble + caja', precio: 300 }
            ]
          },
          {
            id: 'fam-balun-fuente-cctv',
            label: 'Video Balun / Fuente CCTV',
            variants: [
              { id: 'par-balun-hd', label: 'Par Video Balun HD', precio: 350 },
              { id: 'fuente-cctv-12v-2a', label: 'Fuente 12V 2A cámara', precio: 450 },
              { id: 'fuente-cctv-12v-10a', label: 'Fuente central 12V 10A', precio: 1850 }
            ]
          },
          {
            id: 'fam-bateria-ups',
            label: 'Batería sellada para UPS',
            variants: [
              { id: 'bat-ups-12v-7ah', label: '12V 7Ah', precio: 1450 },
              { id: 'bat-ups-12v-9ah', label: '12V 9Ah', precio: 1750 }
            ]
          }
        ]
      }
    ];
    extraAccCats.forEach(function (nuevaCat) {
      if (!cfg.catalogoAccesorios.some(function (c) { return c.cat === nuevaCat.cat; })) {
        cfg.catalogoAccesorios.push(nuevaCat);
      }
    });

    // ✅ TIPO DE DOCUMENTO Y CLIENTE PRIMERO (mismo orden que Reparación)
    html += this._renderDocTypeBlock();
    html += this._renderClienteBlock();

    html += '<div class="rep-block">';
    html += '  <h4 class="rep-block__title"><i class="fa-solid fa-plug"></i> Productos disponibles</h4>';
    html += '  <p class="rep-block__hint">Elige la variante en el desplegable y ajusta la cantidad con + / −. Solo se suman los que tengan cantidad mayor a 0.</p>';

    html += '<div class="acc-filters" id="accFilters">';
    html += '<button type="button" class="acc-filter' + (catActiva === 'all' ? ' active' : '') + '" data-cat="all"><i class="fa-solid fa-layer-group"></i> Todos</button>';
    cfg.catalogoAccesorios.forEach(function (cat) {
      html += '<button type="button" class="acc-filter' + (catActiva === cat.cat ? ' active' : '') + '" data-cat="' + cat.cat + '"><i class="fa-solid ' + (cat.icon || 'fa-box') + '"></i> ' + cat.label + '</button>';
    });
    html += '</div>';

    html += '<div class="rep-search-bar">';
    html += '  <div class="svc-search-wrap rep-search-bar__field">';
    html += '    <i class="fa-solid fa-magnifying-glass svc-search-wrap__icon" aria-hidden="true"></i>';
    html += '    <input type="search" id="accSearch" class="svc-search-wrap__input" placeholder="Buscar cable, RAM, SSD, batería..." autocomplete="off">';
    html += '    <span class="svc-search-wrap__count" id="accCount"></span>';
    html += '  </div>';
    html += '  <button type="button" class="rep-pill" id="accSoloElegidosBtn" data-solo="0"><i class="fa-solid fa-check-double"></i> Solo elegidos</button>';
    html += '  <button type="button" class="rep-pill" id="accDesmarcarTodoBtn"><i class="fa-regular fa-square"></i> Desmarcar todo</button>';
    html += '  <button type="button" class="rep-pill" id="accLimpiarBtn"><i class="fa-solid fa-rotate-left"></i> Limpiar</button>';
    html += '</div>';


    self.accesoriosVariantes = self.accesoriosVariantes || {};
    cfg.catalogoAccesorios.forEach(function (cat) {
      cat.families.forEach(function (fam) {
        if (self.accesoriosVariantes[fam.id] === undefined) {
          self.accesoriosVariantes[fam.id] = '';
        }
      });
    });

    html += '<div class="acc-grid" id="accGrid">';
    cfg.catalogoAccesorios.forEach(function (cat) {
      cat.families.forEach(function (fam) {
        const selId = self.accesoriosVariantes[fam.id];
        const sel = selId ? fam.variants.find(function (v) { return v.id === selId; }) : null;
        const qty = sel ? (parseInt(self.accesorios[sel.id], 10) || 0) : 0;

        html += '<div class="acc-item' + (qty > 0 ? ' acc-item--on' : '') + '" data-cat="' + cat.cat + '" data-family="' + fam.id + '">';
        html += '  <div class="acc-item__head">';
        html += '    <div class="acc-item__name-wrap">';
        html += '      <span class="acc-item__name">' + fam.label + '</span>';
        html += '      <span class="acc-qty" data-acc-qty="' + fam.id + '" title="Cantidad: ' + qty + '">Cant: ' + qty + '</span>';
        html += '    </div>';
        html += '    <span class="acc-item__price" data-acc-price="' + fam.id + '">' + (sel ? 'RD$' + sel.precio.toLocaleString('es-DO') : 'RD$0') + '</span>';
        html += '  </div>';
        html += '  <div class="acc-item__row">';
        html += '    <button type="button" class="acc-btn" data-acc-minus="' + fam.id + '"' + (sel && qty > 0 ? '' : ' disabled') + ' aria-label="Disminuir">−</button>';
        html += '    <select class="acc-variant" data-acc-variant="' + fam.id + '">';
        html += '      <option value=""' + (!sel ? ' selected' : '') + '>— Seleccionar —</option>';
        fam.variants.forEach(function (v) {
          const isSel = (sel && v.id === sel.id) ? ' selected' : '';
          html += '<option value="' + v.id + '" data-precio="' + v.precio + '"' + isSel + '>' + v.label + ' — RD$' + v.precio.toLocaleString('es-DO') + '</option>';
        });
        html += '    </select>';
        html += '    <button type="button" class="acc-btn" data-acc-plus="' + fam.id + '"' + (sel ? '' : ' disabled') + ' aria-label="Aumentar">+</button>';
        html += '  </div>';
        html += '</div>';
      });
    });
    html += '</div>';
    html += '</div>';

    html += this._renderGarantiaBlock();
    html += this._renderValidezBlock();
    html += this._renderObservacionesBlock();

    html += '<div class="rep-total" id="accTotal">';
    html += '  <span class="rep-total__label">TOTAL ESTIMADO:</span>';
    html += '  <span class="rep-total__value" id="accTotalValue">RD$0</span>';
    html += '</div>';

    this.els.fields.innerHTML = html;

    if (catActiva !== 'all') {
      document.querySelectorAll('.acc-item').forEach(function (el) {
        if (el.dataset.cat !== catActiva) el.style.display = 'none';
      });
    }

    function aplicarFiltroAcc() {
      const cat = self.accesoriosCatActiva || 'all';
      const q = ((document.getElementById('accSearch') || {}).value || '').trim().toLowerCase();
      const solo = ((document.getElementById('accSoloElegidosBtn') || {}).dataset || {}).solo === '1';
      let visibles = 0;

      document.querySelectorAll('.acc-item').forEach(function (el) {
        const matchCat = (cat === 'all' || el.dataset.cat === cat);
        const matchTxt = !q || (el.textContent || '').toLowerCase().indexOf(q) !== -1;
        const matchOn = !solo || el.classList.contains('acc-item--on');
        const show = matchCat && matchTxt && matchOn;
        el.style.display = show ? '' : 'none';
        if (show) visibles++;
      });

      const countEl = document.getElementById('accCount');
      if (countEl) {
        countEl.textContent = visibles + (visibles === 1 ? ' producto' : ' productos');
      }
    }

    document.querySelectorAll('.acc-filter').forEach(function (btn) {
      btn.addEventListener('click', function () {
        self.accesoriosCatActiva = btn.dataset.cat;
        document.querySelectorAll('.acc-filter').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        aplicarFiltroAcc();
      });
    });

    const accSearchEl = document.getElementById('accSearch');
    if (accSearchEl) accSearchEl.addEventListener('input', aplicarFiltroAcc);

    const accSoloBtn = document.getElementById('accSoloElegidosBtn');
    if (accSoloBtn) {
      accSoloBtn.addEventListener('click', function () {
        const next = accSoloBtn.dataset.solo === '1' ? '0' : '1';
        accSoloBtn.dataset.solo = next;
        accSoloBtn.classList.toggle('active', next === '1');
        aplicarFiltroAcc();
      });
    }

    const accLimpiarBtn = document.getElementById('accLimpiarBtn');
    if (accLimpiarBtn) {
      accLimpiarBtn.addEventListener('click', function () {
        if (accSearchEl) accSearchEl.value = '';
        if (accSoloBtn) {
          accSoloBtn.dataset.solo = '0';
          accSoloBtn.classList.remove('active');
        }
        self.accesoriosCatActiva = 'all';
        document.querySelectorAll('.acc-filter').forEach(function (b) {
          b.classList.toggle('active', b.dataset.cat === 'all');
        });
        aplicarFiltroAcc();
      });
    }
    const accDesmarcarBtn = document.getElementById('accDesmarcarTodoBtn');
    if (accDesmarcarBtn) {
      accDesmarcarBtn.addEventListener('click', function () {
        self.accesorios = {};
        document.querySelectorAll('.acc-item[data-family]').forEach(function (el) {
          const famId = el.dataset.family;
          self.accesoriosVariantes[famId] = '';
          const sel = el.querySelector('[data-acc-variant]');
          if (sel) sel.value = '';
          const precioEl = el.querySelector('[data-acc-price="' + famId + '"]');
          if (precioEl) precioEl.textContent = 'RD$0';
          refreshFamily(famId);
        });
        aplicarFiltroAcc();
        if (typeof Toast !== 'undefined') Toast.show('Repuestos y accesorios desmarcados', 'info', 1600);
      });
    }

    function refreshFamily(famId) {
      const item = document.querySelector('.acc-item[data-family="' + famId + '"]');
      if (!item) return;
      const fam = self._findFamilyById(famId);
      const selId = self.accesoriosVariantes[famId];
      const qtySel = selId ? (parseInt(self.accesorios[selId], 10) || 0) : 0;

      let totalFamQty = 0;
      let tagsHtml = '';
      if (fam && fam.variants) {
        fam.variants.forEach(function (v) {
          const q = parseInt(self.accesorios[v.id], 10) || 0;
          if (q > 0) {
            totalFamQty += q;
            tagsHtml += '<span class="acc-chosen-tag" data-tag-var="' + v.id + '">';
            tagsHtml += v.label + ' ×' + q;
            tagsHtml += ' <button type="button" data-remove-var="' + v.id + '" data-remove-fam="' + famId + '" aria-label="Quitar ' + v.label + '">×</button>';
            tagsHtml += '</span>';
          }
        });
      }

      const qtyEl = item.querySelector('[data-acc-qty]');
      if (qtyEl) {
        qtyEl.textContent = 'Cant: ' + totalFamQty;
        qtyEl.title = 'Cantidad total en esta tarjeta: ' + totalFamQty;
      }

      let tagsWrap = item.querySelector('.acc-chosen-list');
      if (tagsHtml) {
        if (!tagsWrap) {
          tagsWrap = document.createElement('div');
          tagsWrap.className = 'acc-chosen-list';
          item.appendChild(tagsWrap);
        }
        tagsWrap.innerHTML = tagsHtml;
        tagsWrap.querySelectorAll('[data-remove-var]').forEach(function (rmBtn) {
          rmBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            const vid = rmBtn.dataset.removeVar;
            const fid = rmBtn.dataset.removeFam;
            delete self.accesorios[vid];
            refreshFamily(fid);
          });
        });
      } else if (tagsWrap) {
        tagsWrap.remove();
      }

      const plusBtn = item.querySelector('[data-acc-plus]');
      if (plusBtn) plusBtn.disabled = !selId;

      const minusBtn = item.querySelector('[data-acc-minus]');
      if (minusBtn) minusBtn.disabled = !selId || qtySel <= 0;

      item.classList.toggle('acc-item--on', totalFamQty > 0);
      self._updateAccTotal();
    }

    document.querySelectorAll('.acc-item[data-family]').forEach(function (el) {
      refreshFamily(el.dataset.family);
    });
    aplicarFiltroAcc();


    document.querySelectorAll('[data-acc-variant]').forEach(function (sel) {
      sel.addEventListener('change', function () {
        const famId = sel.dataset.accVariant;
        const opt = sel.options[sel.selectedIndex];

        self.accesoriosVariantes[famId] = opt.value || '';

        const precioEl = document.querySelector('[data-acc-price="' + famId + '"]');
        if (precioEl) {
          precioEl.textContent = opt.value ? 'RD$' + parseInt(opt.dataset.precio, 10).toLocaleString('es-DO') : 'RD$0';
        }

        if (opt.value && !self.accesorios[opt.value]) {
          self.accesorios[opt.value] = 1;
        }

        refreshFamily(famId);
      });
    });


    document.querySelectorAll('[data-acc-plus]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const famId = btn.dataset.accPlus;
        const selId = self.accesoriosVariantes[famId];
        if (!selId) return;
        self.accesorios[selId] = (parseInt(self.accesorios[selId], 10) || 0) + 1;
        refreshFamily(famId);
      });
    });

    document.querySelectorAll('[data-acc-minus]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const famId = btn.dataset.accMinus;
        const selId = self.accesoriosVariantes[famId];
        if (!selId) return;
        const cur = parseInt(self.accesorios[selId], 10) || 0;
        if (cur <= 1) {
          delete self.accesorios[selId];
        } else {
          self.accesorios[selId] = cur - 1;
        }
        refreshFamily(famId);
      });
    });

    this._attachGarantiaHandlers();
    this._attachValidezHandlers();

    if (this.facturaUnlocked || this._tipoAcceso === 'admin') {
      this._actualizarBadgeFactura(true);
      const vw = document.getElementById('repValidezWrap');
      if (vw) vw.style.display = 'block';
    }

    this._updateAccTotal();
  },

  _findFamilyById(famId) {
    const cfg = window.SOPORTE_CONFIG;
    if (!cfg || !cfg.catalogoAccesorios) return null;
    let found = null;
    cfg.catalogoAccesorios.forEach(function (cat) {
      cat.families.forEach(function (fam) {
        if (fam.id === famId) found = fam;
      });
    });
    return found;
  },

  _updateAccTotal() {
    const self = this;
    const cfg = window.SOPORTE_CONFIG;
    if (!cfg || !cfg.catalogoAccesorios) return;
    
    const preciosMap = {};
    cfg.catalogoAccesorios.forEach(function (cat) {
      cat.families.forEach(function (fam) {
        fam.variants.forEach(function (v) {
          preciosMap[v.id] = Number(v.precio) || 0;
        });
      });
    });

    let baseTotal = 0;
    const acc = self.accesorios || {};
    Object.keys(acc).forEach(function (id) {
      const qty = parseInt(acc[id], 10) || 0;
      if (qty > 0) baseTotal += qty * (preciosMap[id] || 0);
    });

    const tramo = self.garantiaTramos.find(function (t) { return t.dias === self.garantiaSeleccionada; });
    let garantiaAmount = 0;
    if (tramo && tramo.pct > 0 && self.cobrarGarantia !== false) {
      garantiaAmount = Math.round(baseTotal * tramo.pct);
    }


    const total = baseTotal + garantiaAmount;
    const el = document.getElementById('accTotalValue');
    if (el) el.textContent = 'RD$' + total.toLocaleString('es-DO');
  },

  // ============================================
  // RENDER · Reparación Técnica
  // ============================================
  renderReparacionFields() {
    const cfg = window.SOPORTE_CONFIG;
    if (!cfg) {
      this.els.fields.innerHTML = '<p style="text-align:center;color:var(--neon-red);">Error: falta servicios-config.js</p>';
      return;
    }

        cfg.problemas = cfg.problemas || [];
    const extrasCatalogo = [
      // Impresoras
      { id: 'cambio-rodillos-impresora', cat: 'impresora', label: 'Cambio / limpieza de rodillos de arrastre', precio: 1200 },
      { id: 'cambio-encoder-impresora', cat: 'impresora', label: 'Limpieza / cambio de cinta encoder y disco', precio: 1400 },
      { id: 'reset-almohadillas-software', cat: 'impresora', label: 'Reset de contador de almohadillas por software', precio: 900 },
      { id: 'config-impresora-wifi-red', cat: 'impresora-red', label: 'Configuración de impresora en red / WiFi y escáner SMB', precio: 1300 },
      { id: 'mantenimiento-laser-fusor', cat: 'impresora', label: 'Mantenimiento preventivo impresora láser y unidad fusora', precio: 2500 },

      // Laptop / PC
      { id: 'mantenimiento-termico-pc', cat: 'pc', label: 'Limpieza interna completa y cambio de pasta térmica', precio: 1500 },
      { id: 'cambio-pila-cmos', cat: 'pc', label: 'Reemplazo de pila CMOS CR2032 y ajuste de fecha/BIOS', precio: 450 },
      { id: 'instalacion-memoria-ram', cat: 'pc', label: 'Instalación o ampliación de memoria RAM (mano de obra)', precio: 650 },
      { id: 'reemplazo-memoria-ram', cat: 'pc', label: 'Diagnóstico y reemplazo de módulo de memoria RAM dañado', precio: 750 },
      { id: 'instalacion-disco-hdd-ssd', cat: 'pc', label: 'Instalación física de disco duro HDD o SSD SATA 2.5" / 3.5"', precio: 800 },
      { id: 'instalacion-ssd-nvme', cat: 'pc', label: 'Instalación de unidad SSD M.2 NVMe y disipador térmico', precio: 900 },
      { id: 'reemplazo-clonacion-disco', cat: 'pc', label: 'Reemplazo de disco duro con clonación de sistema y archivos', precio: 1600 },
      { id: 'cambio-cable-sata-caddy', cat: 'pc', label: 'Instalación de segundo disco en caddy DVD o adaptador SATA', precio: 850 },
      { id: 'cambio-ventilador-cpu', cat: 'pc', label: 'Reemplazo de ventilador / cooler de CPU o chasis', precio: 950 },
      { id: 'cambio-parlantes-webcam-laptop', cat: 'pc', label: 'Reemplazo de bocinas internas, webcam o antena WiFi de laptop', precio: 1300 },
      { id: 'cambio-tarjeta-wifi-pc', cat: 'pc', label: 'Instalación de tarjeta Wi-Fi + Bluetooth M.2 / PCIe con antenas internas adhesivas (MAIN/AUX)', precio: 1200 },
      { id: 'reparacion-encendido-pc', cat: 'pc', label: 'Reparación de PC que no enciende (corrección de falla y pruebas)', precio: 2200 },
      { id: 'cambio-fuente-poder-pc', cat: 'pc', label: 'Reemplazo de fuente de poder (PSU) de PC de escritorio', precio: 1200 },
      { id: 'instalacion-tarjeta-grafica', cat: 'pc', label: 'Instalación de tarjeta gráfica (GPU) y configuración de drivers', precio: 1100 },
      { id: 'cambio-procesador-cpu', cat: 'pc', label: 'Instalación o actualización de procesador (CPU) y pasta térmica', precio: 1600 },
      { id: 'instalacion-refrigeracion-liquida', cat: 'pc', label: 'Instalación de refrigeración líquida AIO para procesador', precio: 2000 },
      { id: 'reemplazo-placa-madre', cat: 'pc', label: 'Reemplazo completo de tarjeta madre (motherboard) y pruebas', precio: 2800 },
      { id: 'traslado-gabinete-pc', cat: 'pc', label: 'Migración completa de componentes a gabinete nuevo', precio: 2400 },
      { id: 'actualizacion-bios-firmware', cat: 'pc', label: 'Actualización segura de BIOS / UEFI y firmware de disco', precio: 900 },
      { id: 'instalacion-disco-servidor-nas', cat: 'servidor', label: 'Instalación y reconstrucción de disco en servidor o NAS (RAID)', precio: 2200 },
      { id: 'ampliacion-ram-servidor', cat: 'servidor', label: 'Instalación de memoria RAM ECC y verificación en servidor', precio: 1800 },
      { id: 'cambio-pantalla-laptop', cat: 'pc', label: 'Reemplazo de pantalla de laptop (mano de obra)', precio: 1800 },
      { id: 'cambio-teclado-laptop', cat: 'pc', label: 'Reemplazo de teclado de laptop (mano de obra)', precio: 1500 },
      { id: 'reparacion-jack-carga', cat: 'pc', label: 'Reparación / cambio de pin o puerto de carga', precio: 2200 },
      { id: 'ensamblaje-pc-escritorio', cat: 'pc', label: 'Ensamblaje completo de PC y gestión de cables', precio: 2200 },
      { id: 'recuperacion-datos-disco', cat: 'pc', label: 'Recuperación lógica de archivos borrados / partición', precio: 2800 },
      { id: 'diagnostico-hardware-pc', cat: 'pc', label: 'Diagnóstico técnico completo de hardware y fuente', precio: 800 },

      // Software / Licencias
      { id: 'limpieza-virus-malware', cat: 'software', label: 'Eliminación de virus, malware y optimización de arranque', precio: 1200 },
      { id: 'config-correo-corporativo', cat: 'software', label: 'Configuración de correo corporativo en Outlook / móvil', precio: 900 },
      { id: 'instalacion-drivers-programas', cat: 'software', label: 'Instalación de drivers y paquete de programas básicos', precio: 1000 },
      { id: 'respaldo-nube-automatico', cat: 'software', label: 'Configuración de respaldo automático en la nube', precio: 1500 },

      // Redes / Routers / Cableado
      { id: 'ponchado-punto-red-cat6', cat: 'red', label: 'Ponchado y certificación de punto de red Cat6 (jack + plug)', precio: 650 },
      { id: 'tendido-cable-utp-punto', cat: 'red', label: 'Tendido de cableado estructurado UTP por punto (mano de obra)', precio: 1800 },
      { id: 'config-router-mesh-ap', cat: 'red', label: 'Configuración de router, Access Point o sistema WiFi Mesh', precio: 1500 },
      { id: 'config-vlan-mikrotik-cisco', cat: 'red', label: 'Configuración de VLANs, DHCP y reglas firewall en router', precio: 3200 },
      { id: 'config-vpn-sitio-usuario', cat: 'red', label: 'Configuración de VPN remota (WireGuard / OpenVPN / IPsec)', precio: 2800 },
      { id: 'ordenamiento-rack-comunicaciones', cat: 'red', label: 'Peinado, etiquetado y organización de rack de red', precio: 4500 },

      // Servidores / NAS
      { id: 'config-nas-raid-usuarios', cat: 'servidor', label: 'Configuración inicial de NAS, arreglo RAID y permisos', precio: 3800 },
      { id: 'config-servidor-ad-archivos', cat: 'servidor', label: 'Configuración de servidor de archivos / usuarios compartidos', precio: 4500 },
      { id: 'virtualizacion-proxmox-hyperv', cat: 'servidor', label: 'Instalación de hipervisor (Proxmox / Hyper-V / ESXi)', precio: 4800 },

      // Cámaras / DVR / NVR
      { id: 'instalacion-camara-cctv', cat: 'camara', label: 'Instalación y enfoque de cámara CCTV / IP (por unidad)', precio: 1500 },
      { id: 'config-dvr-nvr-app-movil', cat: 'camara', label: 'Configuración de DVR / NVR, disco duro y vista en celular', precio: 1800 },
      { id: 'mantenimiento-sistema-cctv', cat: 'camara', label: 'Mantenimiento de sistema CCTV (baluns, fuentes y limpieza)', precio: 2200 },

      // TV / Pantallas
      { id: 'instalacion-soporte-tv-grande', cat: 'tv', label: 'Instalación de soporte articulado TV 43" a 75" en pared', precio: 1600 },
      { id: 'config-smart-tv-apps-red', cat: 'tv', label: 'Configuración de Smart TV, red, apps y barra de sonido', precio: 900 },

      // Abanicos / Electro
      { id: 'mantenimiento-abanico-lubricacion', cat: 'abanicos', label: 'Desarme, limpieza y lubricación de motor / bujes de abanico', precio: 750 },
      { id: 'cambio-capacitor-abanico', cat: 'abanicos', label: 'Reemplazo de capacitor / selector de velocidad de abanico', precio: 850 },

      // Energía / UPS / Inversores
      { id: 'cambio-bateria-ups', cat: 'energia', label: 'Reemplazo y prueba de batería interna de UPS (mano de obra)', precio: 800 },
      { id: 'revision-inversor-baterias', cat: 'energia', label: 'Revisión de inversor, bornes, agua destilada y carga de baterías', precio: 1500 },
      { id: 'instalacion-protector-voltaje', cat: 'energia', label: 'Instalación de protector de voltaje / regleta rack para equipos', precio: 950 }
    ];
    cfg.problemas.forEach(function (p) {
      if ((p.label || '').trim() === 'No enciende (diagnóstico)' && Number(p.precio) === 1500) {
        p.label = 'No enciende (diagnóstico impresora)';
      }
    });
    extrasCatalogo.forEach(function (nuevo) {
      const existente = cfg.problemas.find(function (p) { return p.id === nuevo.id; });
      if (!existente) {
        cfg.problemas.push(nuevo);
      } else {
        existente.cat = nuevo.cat;
        existente.label = nuevo.label;
        existente.precio = nuevo.precio;
      }
    });



    this.els.scopeTitle.textContent = 'Detalles de la reparación';

    const now = new Date();
    const yy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const hoy = yy + mm + dd;
    let contador = 1;
    try {
      const counters = JSON.parse(localStorage.getItem('jcdc_doc_counter') || '{}');
      contador = (counters[hoy] || 0) + 1;
      counters[hoy] = contador;
      localStorage.setItem('jcdc_doc_counter', JSON.stringify(counters));
    } catch (e) {
      contador = Math.floor(Math.random() * 900) + 100;
    }
    const numDoc = 'COT-' + hoy + '-' + String(contador).padStart(3, '0');
    const diasValidez = this.diasValidez || ((cfg.documentos && cfg.documentos.cotizacionValidezDias) || 15);
    const venc = new Date(now.getTime() + diasValidez * 24 * 60 * 60 * 1000);

    this.reparacion = {
      equipo: '',
      marca: '',
      modelo: '',
      problemas: [],
      descripcion: '',
      tipoDoc: 'cotizacion',
      estado: 'pagada',
      garantia: this.garantiaSeleccionada,
      numero: numDoc,
      fechaEmision: now.toISOString().slice(0, 10),
      fechaVencimiento: venc.toISOString().slice(0, 10),
      diasValidez: diasValidez,
      codigoVerificacion: '',
      timestamp: now.getTime(),
      cliente: { nombre: '', cedula: '', telefono: '', email: '', direccion: '' }
    };

    const self = this;

    let html = '';

    // Tipo documento
    html += '<div class="rep-doc-type">';
    html += '  <button type="button" class="rep-doc-btn active" data-tipodoc="cotizacion">';
    html += '    <i class="fa-solid fa-file-invoice"></i> COTIZACIÓN';
    html += '    <small>Documento informativo · válido ' + diasValidez + ' días</small>';
    html += '  </button>';
    html += '  <button type="button" class="rep-doc-btn rep-doc-btn--locked" data-tipodoc="factura">';
    html += '    <i class="fa-solid fa-file-invoice-dollar"></i> FACTURA ';
    html += '    <span class="rep-lock-badge"><i class="fa-solid fa-lock"></i> PRIVADO</span>';
    html += '    <small>Requiere contraseña · solo personal autorizado</small>';
    html += '  </button>';
    html += '</div>';

    // Estado factura
    html += '<div class="rep-estado" id="repEstadoWrap" style="display:none;">';
    html += '  <label class="rep-estado__label">Estado de la factura:</label>';
    html += '  <div class="rep-estado__opts">';
    html += '    <button type="button" class="rep-estado-btn active" data-estado="pagada"><i class="fa-solid fa-circle-check"></i> PAGADA</button>';
    html += '    <button type="button" class="rep-estado-btn" data-estado="no-pagada"><i class="fa-solid fa-circle-xmark"></i> NO PAGADA</button>';
    html += '  </div>';
    html += '</div>';

    // Cliente
    html += '<div class="rep-block">';
    html += '  <h4 class="rep-block__title"><i class="fa-solid fa-user"></i> Datos del cliente</h4>';
    html += '  <div class="rep-grid-2">';
    html += '    <div class="tool-field"><label for="repCliente">Nombre completo *</label>';
    html += '      <input type="text" id="repCliente" class="tool-input" placeholder="Ej: Juan Pérez"></div>';
    html += '    <div class="tool-field"><label for="repCedula">Cédula / RNC</label>';
    html += '      <input type="text" id="repCedula" class="tool-input" placeholder="000-0000000-0"></div>';
    html += '    <div class="tool-field"><label for="repTelefono">Teléfono *</label>';
    html += '      <input type="tel" id="repTelefono" class="tool-input" placeholder="000-000-0000"></div>';
    html += '    <div class="tool-field"><label for="repEmail">Email *</label>';
    html += '      <input type="email" id="repEmail" class="tool-input" placeholder="cliente@email.com"></div>';
    html += '  </div>';
    html += '  <div class="tool-field" style="margin-top:var(--space-sm);"><label for="repDireccion">Dirección *</label>';
    html += '    <input type="text" id="repDireccion" class="tool-input" placeholder="Dirección del cliente"></div>';
    html += '</div>';

    // Equipo
    html += '<div class="rep-block">';
    html += '  <h4 class="rep-block__title"><i class="fa-solid fa-microchip"></i> Equipo / categoría</h4>';
    html += '  <div class="tool-field" style="margin-bottom:var(--space-sm);">';
    html += '    <label>Filtrar por tipo de equipo</label>';
    html += '    <div class="rep-pills" id="repEquipo">';
    html += '<button type="button" class="rep-pill active" data-equipo="all"><i class="fa-solid fa-border-all"></i> Todos</button>';
    html += '<button type="button" class="rep-pill" data-equipo="reparacion-directa"><i class="fa-solid fa-screwdriver-wrench"></i> Reparación directa</button>';
    cfg.equipos.forEach(function (eq) {
      if (eq.id === 'otro') return;
      html += '<button type="button" class="rep-pill" data-equipo="' + eq.id + '">';
      html += '<i class="fa-solid ' + eq.icon + '"></i> ' + eq.label;
      html += '</button>';
    });
    html += '<button type="button" class="rep-pill" data-equipo="abanicos"><i class="fa-solid fa-fan"></i> Abanicos / Electro</button>';
    html += '<button type="button" class="rep-pill" data-equipo="energia"><i class="fa-solid fa-bolt"></i> Energía / UPS / Inversores</button>';
    html += '<button type="button" class="rep-pill" data-equipo="software"><i class="fa-solid fa-window-restore"></i> Software / Licencias</button>';
    html += '<button type="button" class="rep-pill" data-equipo="otro"><i class="fa-solid fa-ellipsis"></i> Otro equipo</button>';
    html += '    </div>';
    html += '  </div>';
    html += '  <div id="repMarcaWrap" style="display:none;">';
    html += '    <select id="repMarca" aria-hidden="true" tabindex="-1"></select>';
    html += '    <input type="hidden" id="repMarcaManual" value="">';
    html += '    <input type="hidden" id="repModelo" value="">';
    html += '  </div>';
    html += '</div>';
    html += '<div class="rep-block">';
    html += '  <h4 class="rep-block__title"><i class="fa-solid fa-screwdriver-wrench"></i> Trabajos y servicios</h4>';
    html += '  <p class="rep-block__hint">Busca o filtra los servicios; la marca y el modelo se asignan en el detalle.</p>';
    html += '  <div class="rep-search-bar">';
    html += '    <div class="svc-search-wrap rep-search-bar__field">';
    html += '      <i class="fa-solid fa-magnifying-glass svc-search-wrap__icon" aria-hidden="true"></i>';
    html += '      <input type="search" id="repSearch" class="svc-search-wrap__input" placeholder="Buscar servicio o falla..." autocomplete="off">';
    html += '      <span class="svc-search-wrap__count" id="repJobsCount"></span>';
    html += '    </div>';

    html += '    <button type="button" class="rep-pill" id="repSoloMarcadosBtn" data-solo-marcados="0"><i class="fa-solid fa-check-double"></i> Solo marcados</button>';
    html += '    <button type="button" class="rep-pill" id="repDesmarcarTodoBtn"><i class="fa-regular fa-square"></i> Desmarcar todo</button>';
    html += '    <button type="button" class="rep-pill" id="repLimpiarFiltroBtn"><i class="fa-solid fa-rotate-left"></i> Limpiar</button>';
    html += '  </div>';


    html += '<div class="rep-problems" id="repProblems">';
    cfg.problemas.forEach(function (p) {
      html += '<div class="rep-problem" data-cat="' + p.cat + '" data-problema="' + p.id + '" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">';
      html += '  <label style="display:flex;align-items:center;gap:8px;flex:1;min-width:190px;cursor:pointer;">';
      html += '    <input type="checkbox" value="' + p.id + '" data-precio="' + p.precio + '">';
      html += '    <span class="rep-problem__name">' + p.label + '</span>';
      html += '    <span class="acc-qty" data-prob-badge="' + p.id + '" style="display:none;margin-left:6px;">x1</span>';
      html += '  </label>';
      html += '  <div style="display:inline-flex;align-items:center;gap:4px;">';
      html += '    <button type="button" class="acc-btn" data-prob-minus="' + p.id + '" style="width:30px;height:30px;font-size:1rem;">−</button>';
      html += '    <input type="number" min="1" max="99" value="1" data-prob-qty="' + p.id + '" aria-label="Cantidad" style="width:52px;height:30px;border-radius:6px;background:#0a0a0f;color:#fff;border:1px solid rgba(0,240,255,0.25);text-align:center;">';
      html += '    <button type="button" class="acc-btn" data-prob-plus="' + p.id + '" style="width:30px;height:30px;font-size:1rem;">+</button>';
      html += '  </div>';
      html += '  <span class="rep-problem__price" data-prob-subtotal="' + p.id + '">RD$' + p.precio.toLocaleString('es-DO') + '</span>';
      html += '</div>';
    });
    html += '  </div>';
    html += '</div>';

    html += this._renderGarantiaBlock();
    html += this._renderValidezBlock();

    // Observaciones
    html += '<div class="rep-block">';
    html += '  <h4 class="rep-block__title"><i class="fa-solid fa-comment"></i> Observaciones</h4>';
    html += '  <textarea id="repDesc" class="tool-input" rows="3" placeholder="Ej: Impresora Epson L3250 regaba tinta, se desarmó, lavó y armó completa..."></textarea>';
    html += '</div>';

    html += '<div class="rep-total" id="repTotal">';
    html += '  <span class="rep-total__label">TOTAL ESTIMADO:</span>';
    html += '  <span class="rep-total__value" id="repTotalValue">RD$0</span>';
    html += '</div>';

    this.els.fields.innerHTML = html;

    if (self.facturaUnlocked || self._tipoAcceso === 'admin') {
      self._actualizarBadgeFactura(true);
      const vw = document.getElementById('repValidezWrap');
      if (vw) vw.style.display = 'block';
    }

    document.querySelectorAll('.rep-doc-btn').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        const tipo = btn.dataset.tipodoc;

        if (tipo === 'cotizacion') {
          if (!self.cotizacionUnlocked) {
            const ok = await self.pedirCodigoOTP();
            if (!ok) return;
          }
        }

        if (tipo === 'factura') {
          if (self._tipoAcceso === 'admin' || self.facturaUnlocked) {
            // ya autorizado
          } else if (self._tipoAcceso === 'client') {
            if (typeof Toast !== 'undefined') Toast.show('Factura solo disponible para administrador', 'info', 2500);
            return;
          } else {
            const ok = await self.pedirPasswordFactura();
            if (!ok) return;
            self._tipoAcceso = 'admin';
          }
        }

        document.querySelectorAll('.rep-doc-btn').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');

        if (self.reparacion.tipoDoc !== tipo) {
          const prefijoActual = (self.reparacion.numero || '').slice(0, 3);
          const prefijoNuevo = (tipo === 'factura') ? 'FAC' : 'COT';
          if (prefijoActual !== prefijoNuevo) {
            const partes = (self.reparacion.numero || '').split('-');
            if (partes.length >= 2) {
              self.reparacion.numero = prefijoNuevo + '-' + partes.slice(1).join('-');
            }
          }
        }

        self.reparacion.tipoDoc = tipo;

        if (tipo === 'factura') {
          btn.classList.remove('rep-doc-btn--locked');
        } else if (!self.facturaUnlocked) {
          const fb = document.querySelector('.rep-doc-btn[data-tipodoc="factura"]');
          if (fb) fb.classList.add('rep-doc-btn--locked');
        }

        const estadoWrap = document.getElementById('repEstadoWrap');
        if (estadoWrap) estadoWrap.style.display = (tipo === 'factura') ? 'block' : 'none';

        const validezWrap = document.getElementById('repValidezWrap');
        if (validezWrap) {
          const esAdmin = (self._tipoAcceso === 'admin' || self.facturaUnlocked);
          validezWrap.style.display = (tipo === 'cotizacion' && esAdmin) ? 'block' : 'none';
        }
      });
    });

    document.querySelectorAll('.rep-estado-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('.rep-estado-btn').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        self.reparacion.estado = btn.dataset.estado;
      });
    });

    const clientFieldMap = {
      Cliente:   'nombre',
      Cedula:    'cedula',
      Telefono:  'telefono',
      Email:     'email',
      Direccion: 'direccion'
    };
    Object.keys(clientFieldMap).forEach(function (field) {
      const el = document.getElementById('rep' + field);
      if (!el) return;
      el.addEventListener('input', function (e) {
        self.reparacion.cliente[clientFieldMap[field]] = e.target.value;
      });
    });

    document.querySelectorAll('.rep-pill[data-equipo]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('.rep-pill').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        self.reparacion.equipo = btn.dataset.equipo;
        self.loadMarcasByEquipo(btn.dataset.equipo);
        self.filterProblemsByEquipo(btn.dataset.equipo);
        
        const problemsContainer = document.getElementById('repProblems');
        if (problemsContainer) problemsContainer.style.display = 'grid';

        self.updateRepTotal();
      });
    });

    const marcaSel = document.getElementById('repMarca');
    const marcaManualEl = document.getElementById('repMarcaManual');
    if (marcaSel) {
      marcaSel.addEventListener('change', function (e) {
        const manualVal = marcaManualEl ? marcaManualEl.value.trim() : '';
        self.reparacion.marca = e.target.value || manualVal;
      });
    }
    if (marcaManualEl) {
      marcaManualEl.addEventListener('input', function (e) {
        const txt = e.target.value.trim();
        self.reparacion.marca = txt || (marcaSel ? marcaSel.value : '');
      });
    }

    const modeloEl = document.getElementById('repModelo');
    if (modeloEl) modeloEl.addEventListener('input', function (e) { self.reparacion.modelo = e.target.value; });

    document.querySelectorAll('.rep-problem input[type="checkbox"]').forEach(function (chk) {
      chk.addEventListener('change', function () {
        const row = chk.closest('.rep-problem');
        self.renderUnidadesProblema(row, chk.value);
        self.updateRepTotal();
      });
    });

    document.querySelectorAll('[data-prob-qty]').forEach(function (qtyInp) {
      function onQtyChange() {
        const pid = qtyInp.getAttribute('data-prob-qty');
        self._setCantidadProblema(pid, qtyInp.value);
      }
      qtyInp.addEventListener('input', onQtyChange);
      qtyInp.addEventListener('change', onQtyChange);
    });

    document.querySelectorAll('[data-prob-minus]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const pid = btn.getAttribute('data-prob-minus');
        const inp = document.querySelector('[data-prob-qty="' + pid + '"]');
        const cur = parseInt(inp && inp.value, 10) || 1;
        self._setCantidadProblema(pid, cur - 1);
      });
    });

    document.querySelectorAll('[data-prob-plus]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const pid = btn.getAttribute('data-prob-plus');
        const inp = document.querySelector('[data-prob-qty="' + pid + '"]');
        const cur = parseInt(inp && inp.value, 10) || 1;
        self._setCantidadProblema(pid, cur + 1);
      });
    });

    document.querySelectorAll('.rep-problem').forEach(function (label) {
      const input = label.querySelector('input');
      if (!input) return;

      input.addEventListener('change', function () {
        label.classList.toggle('checked', input.checked);
        const pid = input.value;
        const qtyInp = label.querySelector('[data-prob-qty="' + pid + '"]');
        const qty = Math.max(1, parseInt(qtyInp && qtyInp.value, 10) || 1);
        const badgeEl = label.querySelector('[data-prob-badge="' + pid + '"]');
        if (badgeEl) {
          badgeEl.textContent = 'x' + qty;
          badgeEl.style.display = input.checked ? 'inline-flex' : 'none';
        }
                self.reparacion.problemas = Array.from(document.querySelectorAll('.rep-problem input:checked'))
          .map(function (i) { return i.value; });
        self.filterProblemsByEquipo(self.reparacion ? self.reparacion.equipo : 'all');
        self.updateRepTotal();
      });


            label.addEventListener('click', function (e) {
        if (e.target.closest('button, [data-prob-minus], [data-prob-plus], [data-prob-qty]')) return;
        if (e.target === input) return;
        if (e.target.closest('label')) e.preventDefault();
        input.checked = !input.checked;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });

    });

    const searchEl = document.getElementById('repSearch');
    if (searchEl) {
      searchEl.addEventListener('input', function () {
        self.filterProblemsByEquipo(self.reparacion ? self.reparacion.equipo : 'all');
      });
    }
    const soloBtn = document.getElementById('repSoloMarcadosBtn');
    if (soloBtn) {
      soloBtn.addEventListener('click', function () {
        const next = soloBtn.dataset.soloMarcados === '1' ? '0' : '1';
        soloBtn.dataset.soloMarcados = next;
        soloBtn.classList.toggle('active', next === '1');
        self.filterProblemsByEquipo(self.reparacion ? self.reparacion.equipo : 'all');
      });
    }
    const limpiarBtn = document.getElementById('repLimpiarFiltroBtn');
    if (limpiarBtn) {
      limpiarBtn.addEventListener('click', function () {
        if (searchEl) searchEl.value = '';
        if (soloBtn) {
          soloBtn.dataset.soloMarcados = '0';
          soloBtn.classList.remove('active');
        }
        document.querySelectorAll('.rep-pill[data-equipo]').forEach(function (b) {
          b.classList.toggle('active', b.dataset.equipo === 'all');
        });
        if (self.reparacion) self.reparacion.equipo = 'all';
        self.filterProblemsByEquipo('all');
      });
    }
        const desmarcarBtn = document.getElementById('repDesmarcarTodoBtn');
    if (desmarcarBtn) {
      desmarcarBtn.addEventListener('click', function () {
        document.querySelectorAll('.rep-problem input[type="checkbox"]:checked').forEach(function (chk) {
          chk.checked = false;
          const row = chk.closest('.rep-problem');
          if (row) {
            row.classList.remove('checked');
            const badge = row.querySelector('[data-prob-badge]');
            if (badge) badge.style.display = 'none';
          }
        });
        if (self.reparacion) self.reparacion.problemas = [];
        self.filterProblemsByEquipo(self.reparacion ? self.reparacion.equipo : 'all');
        self.updateRepTotal();
        if (typeof Toast !== 'undefined') Toast.show('Servicios desmarcados', 'info', 1600);
      });
    }

    const descEl = document.getElementById('repDesc');
    if (descEl) descEl.addEventListener('input', function (e) { self.reparacion.descripcion = e.target.value; });
    self.filterProblemsByEquipo('all');

    this._attachGarantiaHandlers();
    this._attachValidezHandlers();

    if (self.facturaUnlocked && window.auth && window.auth.currentUser) {
      self._activarModoAdmin();
    }
  },

  loadMarcasByEquipo(equipo) {
    const cfg = window.SOPORTE_CONFIG;
    let marcas = [];
    if (!equipo || equipo === 'all' || equipo === 'otro') {
      const setMarcas = new Set();
      Object.keys(cfg.marcas || {}).forEach(function (k) {
        (cfg.marcas[k] || []).forEach(function (m) { setMarcas.add(m); });
      });
      marcas = Array.from(setMarcas);
    } else {
      marcas = cfg.marcas[equipo] || cfg.marcas['otro'] || ['Otra'];
    }

    const select = document.getElementById('repMarca');
    const wrap = document.getElementById('repMarcaWrap');
    if (!select || !wrap) return;
    select.innerHTML = '<option value="">— Selecciona una marca —</option>';
    marcas.forEach(function (m) {
      const opt = document.createElement('option');
      opt.value = m;
      opt.textContent = m;
      select.appendChild(opt);
    });
    wrap.style.display = 'none';
  },

  filterProblemsByEquipo(equipo) {
    const q = ((document.getElementById('repSearch') || {}).value || '').trim().toLowerCase();
    const soloMarcados = ((document.getElementById('repSoloMarcadosBtn') || {}).dataset || {}).soloMarcados === '1';
    let visibles = 0;

    document.querySelectorAll('.rep-problem').forEach(function (item) {
      const cat = item.dataset.cat;
      const chk = item.querySelector('input[type="checkbox"]');
      const checked = !!(chk && chk.checked);
      const text = (item.textContent || '').toLowerCase();
      const esAbanico = /abanico|ventilador/.test(text) || cat === 'abanicos';
      const esEnergia = /\bups\b|inversor|bater[ií]a|voltaje|regleta/.test(text) || cat === 'energia';
      const esSoftware = /windows|office|virus|malware|correo|outlook|driver|software|nube/.test(text) || cat === 'software';
      const esReparacionDirecta = /reparaci[oó]n|cambio|reemplazo|atasco|tapado|cabezal|almohadilla|rodillo|encoder|bisagra|jack|puerto|bater[ií]a|pantalla|teclado|capacitor|bujes|recuperaci[oó]n|diagn[oó]stico|revisi[oó]n|desarme/.test(text);
      let matchEq = (!equipo || equipo === 'all' || equipo === 'otro' || cat === equipo);
      if (equipo === 'reparacion-directa') matchEq = esReparacionDirecta;
      else if (equipo === 'abanicos') matchEq = esAbanico;
      else if (equipo === 'energia') matchEq = esEnergia;
      else if (equipo === 'software') matchEq = esSoftware;
      const matchTxt = (!q || text.indexOf(q) !== -1);
      const matchChk = (!soloMarcados || checked);

      const show = matchEq && matchTxt && matchChk;
      item.dataset.hidden = show ? 'false' : 'true';
      item.style.display = show ? '' : 'none';
      item.classList.toggle('rep-problem--match', matchEq && equipo !== 'all');
      if (show) visibles++;
    });

    const countEl = document.getElementById('repJobsCount');
    if (countEl) {
      countEl.textContent = visibles + (visibles === 1 ? ' trabajo' : ' trabajos');
    }
  },


  _accInjectStyles() {
    if (document.getElementById('acc-custom-styles')) return;
    const s = document.createElement('style');
    s.id = 'acc-custom-styles';
    s.textContent = `
      .acc-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 16px; margin-top: 15px; }
      .acc-item {
        background: linear-gradient(145deg, rgba(20, 20, 30, 0.9), rgba(10, 10, 15, 0.95));
        border: 1px solid rgba(255, 255, 255, 0.05);
        border-radius: 12px; padding: 16px; transition: all 0.3s cubic-bezier(0.25, 0.8, 0.25, 1);
        position: relative; overflow: hidden; display: flex; flex-direction: column; gap: 14px;
        box-shadow: 0 4px 6px rgba(0,0,0,0.2);
      }
      .acc-item:hover { border-color: rgba(0, 240, 255, 0.3); box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4); transform: translateY(-2px); }
      .acc-item--on {
        border-color: rgba(0, 255, 136, 0.5);
        box-shadow: 0 8px 24px rgba(0, 255, 136, 0.15);
        background: linear-gradient(145deg, rgba(0, 255, 136, 0.05), rgba(10, 10, 15, 0.95));
      }
      .acc-item--on::before {
        content: ''; position: absolute; top: 0; left: 0; width: 100%; height: 2px;
        background: linear-gradient(90deg, transparent, #00ff88, transparent);
      }
      .acc-item__head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
      .acc-item__name-wrap { display: flex; flex-direction: column; gap: 6px; }
      .acc-item__name { font-family: 'Rajdhani', sans-serif; font-size: 1.05rem; font-weight: 700; color: #fff; line-height: 1.3; }
      .acc-qty {
        font-family: 'Share Tech Mono', monospace; font-size: 0.75rem; background: rgba(255, 255, 255, 0.05);
        color: #8b93a7; padding: 2px 8px; border-radius: 20px; display: inline-flex; align-items: center;
        justify-content: center; border: 1px solid transparent; width: max-content; transition: all 0.3s;
      }
      .acc-item--on .acc-qty { background: rgba(0, 255, 136, 0.15); color: #00ff88; border-color: rgba(0, 255, 136, 0.3); }
      .acc-item__price { font-family: 'Share Tech Mono', monospace; font-size: 1.1rem; font-weight: 700; color: #00f0ff; text-align: right; white-space: nowrap; }
      .acc-item--on .acc-item__price { color: #00ff88; text-shadow: 0 0 10px rgba(0, 255, 136, 0.3); }
      .acc-item__row { display: flex; gap: 8px; margin-top: auto; }
      .acc-btn {
        width: 38px; height: 38px; flex-shrink: 0; display: flex; align-items: center; justify-content: center;
        background: rgba(255, 255, 255, 0.03); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 8px;
        color: #a0a8b8; font-size: 1.2rem; font-weight: bold; cursor: pointer; transition: all 0.2s;
      }
      .acc-btn:hover:not(:disabled) { background: rgba(0, 240, 255, 0.1); border-color: #00f0ff; color: #00f0ff; }
      .acc-btn:disabled { opacity: 0.2; cursor: not-allowed; }
      .acc-variant {
        flex: 1; min-width: 0; padding: 0 12px; height: 38px;
        background: rgba(0, 0, 0, 0.4); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 8px;
        color: #fff; font-family: 'Rajdhani', sans-serif; font-size: 0.85rem; font-weight: 500;
        outline: none; cursor: pointer; appearance: none; -webkit-appearance: none; text-overflow: ellipsis;
        background-image: url("data:image/svg+xml;charset=US-ASCII,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22292.4%22%20height%3D%22292.4%22%3E%3Cpath%20fill%3D%22%2300f0ff%22%20d%3D%22M287%2069.4a17.6%2017.6%200%200%200-13-5.4H18.4c-5%200-9.3%201.8-12.9%205.4A17.6%2017.6%200%200%200%200%2082.2c0%205%201.8%209.3%205.4%2012.9l128%20127.9c3.6%203.6%207.8%205.4%2012.8%205.4s9.2-1.8%2012.8-5.4L287%2095c3.5-3.5%205.4-7.8%205.4-12.8%200-5-1.9-9.2-5.5-12.8z%22%2F%3E%3C%2Fsvg%3E");
        background-repeat: no-repeat; background-position: right 12px center; background-size: 10px; transition: all 0.2s;
      }
      .acc-variant:focus { border-color: #00f0ff; box-shadow: 0 0 10px rgba(0, 240, 255, 0.15); }
      .acc-variant option { background: #13131a; color: #fff; }
    `;
    document.head.appendChild(s);
  },

  _svcInjectStyles() {
    if (document.getElementById('svc-std-styles')) return;
    const s = document.createElement('style');
    s.id = 'svc-std-styles';
    s.textContent = `
            /* 🎨 NUEVAS TARJETAS PARA EL PASO 1 (SERVICIOS) */
            .quote-hero {
        margin-bottom: 22px !important;
      }
      .quote-panel__head {
        margin-bottom: 10px !important;
      }
      .svc-search-wrap {
        position: relative;
        max-width: 560px;
        margin: -18px auto 26px;
        display: flex;
        align-items: center;
      }
      .svc-search-wrap__icon {
        position: absolute;
        left: 16px;
        color: #6f82a3;
        font-size: 0.92rem;
        pointer-events: none;
      }
      .svc-search-wrap__input {
        width: 100%;
        padding: 11px 104px 11px 42px;
        border-radius: 999px;
        background: rgba(16, 20, 32, 0.9);
        border: 1px solid rgba(0, 240, 255, 0.18);
        color: #f4f7ff;
        font-family: 'Rajdhani', sans-serif;
        font-size: 0.98rem;
        outline: none;
        transition: border-color 0.2s ease, box-shadow 0.2s ease;
      }
      .svc-search-wrap__input:focus {
        border-color: rgba(0, 240, 255, 0.65);
        box-shadow: 0 0 0 3px rgba(0, 240, 255, 0.12);
      }
      .svc-search-wrap__count {
        position: absolute;
        right: 16px;
        font-family: 'Share Tech Mono', monospace;
        font-size: 0.74rem;
        color: #00f0ff;
        pointer-events: none;
        white-space: nowrap;
      }
      .svc-empty-state {
        grid-column: 1 / -1;
        text-align: center;
        padding: 28px 16px;
        border-radius: 12px;
        border: 1px dashed rgba(0, 240, 255, 0.25);
        color: #9aa6be;
        font-size: 1rem;
      }
      [data-theme="light"] .svc-search-wrap__input {
        background: #ffffff;
        border-color: rgba(15, 23, 42, 0.16);
        color: #0f172a;
      }
      [data-theme="light"] .svc-search-wrap__count {
        color: #0284c7;
      }
      [data-theme="light"] .svc-empty-state {
        color: #475569;
        border-color: rgba(15, 23, 42, 0.2);
      }

      .svc-cards-grid {
        display: grid !important;
        grid-template-columns: repeat(auto-fill, minmax(290px, 1fr)) !important;
        gap: 20px !important;
        margin-top: 28px !important;
        width: 100% !important;
        max-width: 100% !important;
        padding: 0 !important;
        list-style: none !important;
      }
      .svc-card {
        background: linear-gradient(155deg, rgba(22, 26, 38, 0.92), rgba(10, 12, 18, 0.96)) !important;
        border: 1px solid rgba(0, 240, 255, 0.14) !important;
        border-radius: 14px !important;
        padding: 22px !important;
        transition: transform 0.25s ease, border-color 0.25s ease, box-shadow 0.25s ease, background 0.25s ease !important;
        position: relative !important;
        overflow: hidden !important;
        display: flex !important;
        flex-direction: column !important;
        justify-content: flex-start !important;
        gap: 6px !important;
        box-shadow: 0 8px 20px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.05) !important;
        cursor: pointer !important;
        box-sizing: border-box !important;
        margin: 0 !important;
        width: auto !important;
        height: auto !important;
      }
      .svc-card[data-hidden="true"] { display: none !important; }
            .svc-card--exclusive {
        background: linear-gradient(155deg, rgba(255, 200, 55, 0.11), rgba(14, 16, 26, 0.96)) !important;
        border: 1.5px solid rgba(255, 200, 55, 0.52) !important;
        box-shadow: 0 8px 22px rgba(0, 0, 0, 0.3), inset 0 1px 0 rgba(255, 215, 100, 0.14) !important;
      }
      .svc-card--exclusive:hover {
        border-color: rgba(255, 210, 80, 0.85) !important;
        box-shadow: 0 12px 28px rgba(0, 0, 0, 0.42), 0 0 18px rgba(255, 200, 55, 0.16) !important;
      }
      .svc-card--exclusive {
        overflow: visible !important;
      }
      .svc-card--exclusive .svc-card__head {
        align-items: flex-start !important;
      }
      .svc-card--exclusive .svc-card__name {
        padding-top: 7px !important;
      }


      .svc-card__badge {
        position: absolute;
        top: -11px;
        left: 18px;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 2px 10px;
        border-radius: 999px;
        font-family: 'Share Tech Mono', monospace;
        font-size: 0.66rem;
        letter-spacing: 0.07em;
        color: #ffd166;
        background: #171510;
        border: 1px solid rgba(255, 200, 55, 0.65);
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.45);
        pointer-events: none;
        z-index: 2;
      }
      [data-theme="light"] .svc-card__badge {
        background: #fef9c3 !important;
        border-color: #d97706 !important;
        color: #92400e !important;
      }


      [data-theme="light"] .svc-card--exclusive {
        background: linear-gradient(155deg, #fef9c3, #fffbeb 60%, #ffffff) !important;
        border: 1.5px solid #d97706 !important;
        box-shadow: 0 8px 20px rgba(217, 119, 6, 0.14) !important;
      }
      [data-theme="light"] .svc-card__badge {
        background: rgba(217, 119, 6, 0.12);
        border-color: rgba(217, 119, 6, 0.45);
        color: #b45309;
      }

      .svc-card:hover {
        border-color: rgba(0, 240, 255, 0.45) !important;
        box-shadow: 0 12px 28px rgba(0, 0, 0, 0.42), 0 0 18px rgba(0, 240, 255, 0.12) !important;
        transform: translateY(-3px) !important;
      }
      .svc-card.checked {
        border-color: rgba(0, 255, 136, 0.65) !important;
        box-shadow: 0 12px 28px rgba(0, 255, 136, 0.16), inset 0 1px 0 rgba(0, 255, 136, 0.2) !important;
        background: linear-gradient(155deg, rgba(0, 255, 136, 0.09), rgba(10, 14, 18, 0.96)) !important;
      }

      .svc-card.checked::before {
        content: '';
        position: absolute;
        top: 0; left: 0; width: 100%; height: 2px;
        background: linear-gradient(90deg, transparent, #00ff88, transparent);
      }
      .svc-card__head {
        display: flex !important;
        align-items: center !important;
        gap: 12px !important;
      }
      .svc-card__icon {
        width: 42px !important; height: 42px !important;
        display: flex !important; align-items: center !important; justify-content: center !important;
        background: rgba(0, 240, 255, 0.05) !important;
        border: 1px solid rgba(0, 240, 255, 0.2) !important;
        border-radius: 10px !important;
        color: #00f0ff !important;
        font-size: 1.2rem !important;
        transition: all 0.3s !important;
        flex-shrink: 0 !important;
      }
      .svc-card.checked .svc-card__icon {
        background: rgba(0, 255, 136, 0.1) !important;
        border-color: rgba(0, 255, 136, 0.4) !important;
        color: #00ff88 !important;
        box-shadow: 0 0 15px rgba(0, 255, 136, 0.2) !important;
      }
      /* Stepper superior (1 SERVICIO · 2 ALCANCE · 3 EXTRAS · 4 RESUMEN) */
      .quote-step__num {
        font-size: clamp(1.1rem, 1.3vw, 1.3rem) !important;
      }
      .quote-step__label {
        font-size: clamp(0.92rem, 1.08vw, 1.08rem) !important;
        letter-spacing: 0.06em !important;
      }

            /* Filtros centrados, con aire entre filas y buena separación respecto a los cuadros */
      .quote-services-filters {
        display: flex !important;
        flex-wrap: wrap !important;
        justify-content: center !important;
        align-items: center !important;
        gap: 12px 14px !important;
        margin: 18px auto 38px !important;
        max-width: 960px !important;
        padding: 4px 0 !important;
      }
            .quote-services-filters__chip {
        display: inline-flex !important;
        align-items: center !important;
        gap: 8px !important;
        font-size: 0.84rem !important;
        padding: 10px 18px !important;
        border-radius: 999px !important;
        line-height: 1.2 !important;
        letter-spacing: 0.05em !important;
        white-space: nowrap !important;
        background: rgba(18, 22, 34, 0.88) !important;
        border: 1px solid rgba(0, 240, 255, 0.16) !important;
        color: #b8c4da !important;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.22) !important;
        cursor: pointer !important;
        transition: border-color 0.2s ease, background 0.2s ease, color 0.2s ease, box-shadow 0.2s ease, transform 0.2s ease !important;
      }
      .quote-services-filters__chip:hover {
        transform: translateY(-1px) !important;
        border-color: rgba(0, 240, 255, 0.45) !important;
        background: rgba(0, 240, 255, 0.09) !important;
        color: #f4f7ff !important;
      }
      .quote-services-filters__chip.active {
        background: linear-gradient(135deg, rgba(0, 240, 255, 0.2), rgba(0, 255, 136, 0.14)) !important;
        border-color: rgba(0, 240, 255, 0.72) !important;
        color: #00f0ff !important;
        box-shadow: 0 0 16px rgba(0, 240, 255, 0.2), inset 0 1px 0 rgba(255, 255, 255, 0.12) !important;
      }
      [data-theme="light"] .quote-services-filters__chip {
        background: #f1f5f9 !important;
        border-color: rgba(15, 23, 42, 0.14) !important;
        color: #334155 !important;
        box-shadow: 0 2px 6px rgba(15, 23, 42, 0.06) !important;
      }
      [data-theme="light"] .quote-services-filters__chip:hover {
        background: #e2e8f0 !important;
        border-color: rgba(2, 132, 199, 0.45) !important;
        color: #0f172a !important;
      }
      [data-theme="light"] .quote-services-filters__chip.active {
        background: rgba(2, 132, 199, 0.12) !important;
        border-color: #0284c7 !important;
        color: #0369a1 !important;
        box-shadow: 0 4px 12px rgba(2, 132, 199, 0.14) !important;
      }

      .svc-card.checked .svc-card__head::after {
        content: '\f00c';
        font-family: 'Font Awesome 6 Free';
        font-weight: 900;
        margin-left: auto;
        color: #00ff88;
        font-size: 0.9rem;
        width: 24px;
        height: 24px;
        border-radius: 50%;
        background: rgba(0, 255, 136, 0.14);
        border: 1px solid rgba(0, 255, 136, 0.35);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }
      .svc-card__name {
        font-family: 'Rajdhani', sans-serif !important;
        font-size: clamp(1.25rem, 1.55vw, 1.45rem) !important;
        font-weight: 700 !important;
        color: #f4f7ff !important;
        line-height: 1.2 !important;
        text-align: left !important;
      }
      .svc-card__desc {
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
        min-height: 2.8em;
        margin: 0 !important;
        padding-left: 54px !important;
        font-size: clamp(0.96rem, 1.1vw, 1.05rem) !important;
        color: #9aa6be !important;
        line-height: 1.45 !important;
        text-align: left !important;
      }
      @media (max-width: 480px) {
        .svc-card__desc {
          padding-left: 0 !important;
          margin-top: 6px !important;
        }
      }


      /* ESTILOS DEL PASO 2 */
            /* 🎨 ESTÉTICA UNIFICADA PASO 2 (igual al Paso 1) */
      .rep-doc-type {
        display: grid !important;
        grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
        gap: 18px !important;
        margin-bottom: 24px !important;
      }
      @media (max-width: 640px) {
        .rep-doc-type { grid-template-columns: 1fr !important; }
      }
      .rep-doc-btn {
        background: linear-gradient(155deg, rgba(22, 26, 38, 0.92), rgba(10, 12, 18, 0.96)) !important;
        border: 1px solid rgba(0, 240, 255, 0.14) !important;
        border-radius: 14px !important;
        padding: 22px 20px !important;
        color: #f4f7ff !important;
        font-family: 'Orbitron', sans-serif !important;
        font-size: clamp(1rem, 1.25vw, 1.18rem) !important;
        font-weight: 700 !important;
        letter-spacing: 0.06em !important;
        box-shadow: 0 8px 20px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.05) !important;
        transition: transform 0.25s ease, border-color 0.25s ease, box-shadow 0.25s ease, background 0.25s ease !important;
      }
      .rep-doc-btn:hover {
        border-color: rgba(0, 240, 255, 0.45) !important;
        box-shadow: 0 12px 28px rgba(0, 0, 0, 0.42), 0 0 18px rgba(0, 240, 255, 0.12) !important;
        transform: translateY(-2px) !important;
      }
            .quote-panel[data-panel="2"] > .quote-panel__title,
      .quote-panel[data-panel="2"] > .quote-panel__help {
        text-align: center !important;
      }
      .quote-panel[data-panel="2"] > .quote-panel__help {
        margin-bottom: 26px !important;
      }
      .rep-doc-btn.active {
        border-color: rgba(0, 240, 255, 0.72) !important;
        background: linear-gradient(155deg, rgba(0, 180, 255, 0.16), rgba(10, 16, 28, 0.96)) !important;
        box-shadow: 0 12px 28px rgba(0, 200, 255, 0.18), inset 0 1px 0 rgba(0, 240, 255, 0.28) !important;
        color: #f4f7ff !important;
      }
      .rep-doc-btn.active i {
        color: #00f0ff !important;
      }
      .rep-doc-btn small {
        display: block !important;
        margin-top: 8px !important;
        font-family: 'Rajdhani', sans-serif !important;
        font-size: clamp(0.96rem, 1.1vw, 1.06rem) !important;
        font-weight: 500 !important;
        letter-spacing: 0.02em !important;
        color: #c2cde2 !important;
        opacity: 1 !important;
      }
      .rep-doc-btn.active small {
        color: #bae6fd !important;
      }

      /* Secciones abiertas directamente sobre el formulario (sin cajas anidadas) */
      .rep-block {
        background: transparent !important;
        border: none !important;
        border-top: 1px solid rgba(0, 240, 255, 0.1) !important;
        border-radius: 0 !important;
        padding: 24px 0 8px !important;
        margin-bottom: 18px !important;
        box-shadow: none !important;
      }

      .rep-block__title {
        color: #f4f7ff !important;
        font-family: 'Rajdhani', sans-serif !important;
        font-size: clamp(1.22rem, 1.45vw, 1.38rem) !important;
        font-weight: 700 !important;
        margin-bottom: 8px !important;
      }
      .rep-block__title i {
        color: #00f0ff !important;
      }
      .rep-block__hint {
        color: #9aa6be !important;
        font-size: clamp(0.96rem, 1.1vw, 1.05rem) !important;
        margin-bottom: 16px !important;
      }

      /* Inputs y etiquetas de Datos del cliente y Observaciones */
      .rep-block .tool-field label {
        color: #c8d4e8 !important;
        font-family: 'Rajdhani', sans-serif !important;
        font-size: 0.98rem !important;
        font-weight: 600 !important;
        letter-spacing: 0.03em !important;
        margin-bottom: 6px !important;
        display: block !important;
      }
      .rep-block .tool-input,
      #repDesc,
      #genObservaciones {
        background: rgba(12, 16, 26, 0.92) !important;
        border: 1px solid rgba(0, 240, 255, 0.18) !important;
        border-radius: 10px !important;
        color: #f4f7ff !important;
        font-family: 'Rajdhani', sans-serif !important;
        font-size: 1.02rem !important;
        padding: 11px 14px !important;
        transition: border-color 0.2s ease, box-shadow 0.2s ease !important;
      }
      .rep-block .tool-input::placeholder,
      #repDesc::placeholder,
      #genObservaciones::placeholder {
        color: #7d8ca8 !important;
      }
      .rep-block .tool-input:focus,
      #repDesc:focus,
      #genObservaciones:focus {
        border-color: rgba(0, 240, 255, 0.65) !important;
        box-shadow: 0 0 0 3px rgba(0, 240, 255, 0.12) !important;
        outline: none !important;
      }

      /* Filtros de equipo y botones Solo marcados / Limpiar (idénticos a los chips del Paso 1) */
      .rep-pills {
        gap: 12px 14px !important;
        margin-top: 12px !important;
      }
      .rep-pill {
        display: inline-flex !important;
        align-items: center !important;
        gap: 8px !important;
        font-size: 0.86rem !important;
        padding: 9px 16px !important;
        border-radius: 999px !important;
        background: rgba(18, 22, 34, 0.88) !important;
        border: 1px solid rgba(0, 240, 255, 0.16) !important;
        color: #b8c4da !important;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.22) !important;
        transition: border-color 0.2s ease, background 0.2s ease, color 0.2s ease, box-shadow 0.2s ease, transform 0.2s ease !important;
      }
      .rep-pill:hover {
        transform: translateY(-1px) !important;
        border-color: rgba(0, 240, 255, 0.45) !important;
        background: rgba(0, 240, 255, 0.09) !important;
        color: #f4f7ff !important;
      }
      .rep-pill.active {
        background: linear-gradient(135deg, rgba(0, 240, 255, 0.2), rgba(0, 255, 136, 0.14)) !important;
        border-color: rgba(0, 240, 255, 0.72) !important;
        color: #00f0ff !important;
        box-shadow: 0 0 16px rgba(0, 240, 255, 0.2), inset 0 1px 0 rgba(255, 255, 255, 0.12) !important;
      }

            /* Tinte rojo sutil para FACTURA cuando está bloqueada */
      .rep-doc-btn--locked {
        background: linear-gradient(155deg, rgba(255, 51, 85, 0.11), rgba(18, 12, 18, 0.96)) !important;
        border-color: rgba(255, 51, 85, 0.34) !important;
        box-shadow: 0 8px 20px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 51, 85, 0.14) !important;
      }
      .rep-doc-btn--locked:hover {
        border-color: rgba(255, 51, 85, 0.62) !important;
        box-shadow: 0 12px 28px rgba(0, 0, 0, 0.42), 0 0 18px rgba(255, 51, 85, 0.16) !important;
      }
      .rep-doc-btn--locked > i {
        color: #ff5c77 !important;
      }
      [data-theme="light"] .rep-doc-btn--locked {
        background: linear-gradient(155deg, rgba(220, 38, 38, 0.07), #ffffff) !important;
        border-color: rgba(220, 38, 38, 0.3) !important;
      }

      /* Buscador y tarjetas de Trabajos y servicios (igual al Paso 1) */
      .rep-search-bar {
        display: flex !important;
        flex-wrap: wrap !important;
        justify-content: center !important;
        align-items: center !important;
        gap: 10px !important;
        margin: 8px auto 26px !important;
      }
      .rep-search-bar__field {
        flex: 1 1 250px !important;
        max-width: 360px !important;
        margin: 0 !important;
      }
      .rep-block #repSearch,
      #repSearch {
        border-radius: 999px !important;
        padding: 11px 96px 11px 46px !important;
      }
      /* Modales unificados con la estética del cotizador */
      .pwd-modal {
        background: linear-gradient(155deg, rgba(20, 24, 36, 0.97), rgba(10, 12, 18, 0.98)) !important;
        border: 1px solid rgba(255, 51, 85, 0.48) !important;
        border-radius: 16px !important;
        box-shadow: 0 24px 60px rgba(0, 0, 0, 0.65), 0 0 32px rgba(255, 51, 85, 0.16) !important;
      }
      .pwd-modal.pwd-modal--detail {
        width: 96vw !important;
        max-width: 1320px !important;
        min-height: 86vh !important;
        max-height: 93vh !important;
        overflow: auto !important;
        padding: 28px 32px !important;
        border-color: rgba(0, 240, 255, 0.42) !important;
        box-shadow: 0 24px 60px rgba(0, 0, 0, 0.65), 0 0 32px rgba(0, 240, 255, 0.14) !important;
      }

      .pwd-modal--detail::before {
        background: linear-gradient(90deg, transparent, #00f0ff, transparent) !important;
      }
      .pwd-modal--detail .pwd-modal__title {
        color: #00f0ff !important;
        text-shadow: 0 0 14px rgba(0, 240, 255, 0.35) !important;
      }
      .pwd-modal--detail .pwd-btn--primary {
        background: linear-gradient(135deg, rgba(0, 240, 255, 0.18), rgba(0, 255, 136, 0.12)) !important;
        border-color: rgba(0, 240, 255, 0.72) !important;
        color: #00f0ff !important;
      }
      .pwd-modal--detail .pwd-btn--primary:hover:not(:disabled) {
        background: #00f0ff !important;
        color: #0a0c12 !important;
        box-shadow: 0 0 22px rgba(0, 240, 255, 0.45) !important;
      }
      .rep-modal-item {
        text-align: left !important;
        padding: 16px !important;
        margin-bottom: 14px !important;
        border-radius: 12px !important;
        background: rgba(12, 16, 26, 0.9) !important;
        border: 1px solid rgba(0, 240, 255, 0.18) !important;
      }
      .rep-modal-item__head {
        display: flex !important;
        justify-content: space-between !important;
        align-items: center !important;
        gap: 10px !important;
        margin-bottom: 8px !important;
      }
      .rep-modal-item__title {
        color: #f4f7ff !important;
        font-family: 'Rajdhani', sans-serif !important;
        font-size: 1.08rem !important;
        font-weight: 700 !important;
      }
              .jcdc-confirm-meta {
        display: grid;
        gap: 8px;
        margin: 6px 0 14px;
        padding: 12px 14px;
        border-radius: 10px;
        background: rgba(12, 16, 26, 0.88);
        border: 1px solid rgba(0, 240, 255, 0.2);
        text-align: left;
      }
      .jcdc-confirm-meta > div {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 12px;
        font-size: 0.94rem;
      }
      .jcdc-confirm-meta span {
        color: #9aa6be;
      }
      .jcdc-confirm-meta strong {
        color: #f4f7ff;
      }
      .jcdc-confirm-meta__total {
        color: #00ff88 !important;
        font-family: 'Share Tech Mono', monospace;
      }
      .jcdc-confirm {
        width: min(92vw, 540px) !important;
        max-width: 540px !important;
        padding: 36px 34px 32px !important;
      }
      .jcdc-confirm-meta {
        gap: 11px !important;
        padding: 16px 18px !important;
        margin: 10px 0 18px !important;
      }
      .jcdc-confirm-note {
        margin: 0 0 26px !important;
        font-size: 0.94rem;
        line-height: 1.5;
        color: #a8f0cf;
      }
      .jcdc-confirm__actions {
        margin-top: 8px !important;
        gap: 14px !important;
      }

            [data-theme="light"] .rep-total {
        background: linear-gradient(155deg, rgba(16, 185, 129, 0.1), #ffffff) !important;
        border-color: rgba(5, 150, 105, 0.45) !important;
        box-shadow: 0 8px 20px rgba(15, 23, 42, 0.08) !important;
      }
      [data-theme="light"] .rep-total__label {
        color: #334155 !important;
      }
      [data-theme="light"] .rep-total__value {
        color: #047857 !important;
      }
      [data-theme="light"] .jcdc-confirm-meta {
        background: #f8fafc !important;
        border-color: rgba(15, 23, 42, 0.14) !important;
      }
      [data-theme="light"] .jcdc-confirm-meta span {
        color: #475569 !important;
      }
      [data-theme="light"] .jcdc-confirm-meta strong {
        color: #0f172a !important;
      }
      [data-theme="light"] .jcdc-confirm-meta__total {
        color: #047857 !important;
      }
      [data-theme="light"] .jcdc-confirm-note {
        color: #047857 !important;
      }
      [data-theme="light"] .jcdc-confirm-note i {
        color: #059669 !important;
      }

            /* 🎨 ESTÉTICA UNIFICADA PASO 4 (Resumen, igual a Pasos 1, 2 y 3) */
      .quote-panel[data-panel="4"] > .quote-panel__title,
      .quote-panel[data-panel="4"] > .quote-panel__help {
        text-align: center !important;
      }
      .quote-panel[data-panel="4"] > .quote-panel__help {
        margin-bottom: 26px !important;
      }
      .quote-summary__client,
      .quote-summary__row {
        background: linear-gradient(155deg, rgba(22, 26, 38, 0.92), rgba(10, 12, 18, 0.96)) !important;
        border: 1px solid rgba(0, 240, 255, 0.14) !important;
        border-radius: 14px !important;
        box-shadow: 0 8px 20px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.05) !important;
      }
      .quote-summary__client {
        padding: 20px 22px !important;
        margin-bottom: 16px !important;
      }
      .quote-summary__row {
        padding: 16px 20px !important;
        margin-bottom: 10px !important;
      }
      .quote-summary__totals {
        background: linear-gradient(155deg, rgba(0, 255, 136, 0.1), rgba(10, 14, 18, 0.96)) !important;
        border: 1px solid rgba(0, 255, 136, 0.5) !important;
        border-radius: 14px !important;
        padding: 22px !important;
        margin-top: 18px !important;
        box-shadow: 0 10px 26px rgba(0, 255, 136, 0.12), inset 0 1px 0 rgba(0, 255, 136, 0.18) !important;
      }
      .quote-summary__total-dop--main {
        color: #00ff88 !important;
        font-size: clamp(1.6rem, 2.4vw, 2.1rem) !important;
        font-weight: 800 !important;
      }

            .quote-summary__client-head {
        font-size: clamp(1.12rem, 1.35vw, 1.28rem) !important;
        margin-bottom: 12px !important;
      }
      .quote-summary__client-head > span {
        font-size: clamp(0.95rem, 1.1vw, 1.05rem) !important;
        color: #9fb0cc !important;
      }
      .quote-summary__client-row {
        font-size: clamp(1rem, 1.15vw, 1.12rem) !important;
        padding: 6px 0 !important;
      }
      .quote-summary__client-row > span {
        color: #9aa6be !important;
      }
      .quote-summary__row small {
        display: block !important;
        margin-top: 4px !important;
        font-size: clamp(0.92rem, 1.05vw, 1.02rem) !important;
        color: #9aa6be !important;
      }
      .quote-summary__totals-label {
        font-size: clamp(0.98rem, 1.12vw, 1.08rem) !important;
        letter-spacing: 0.08em !important;
      }
      .quote-summary__total-dop:not(.quote-summary__total-dop--main) {
        font-size: clamp(0.96rem, 1.1vw, 1.06rem) !important;
        color: #b8c4da !important;
      }
      .quote-cta__note {
        font-size: clamp(0.98rem, 1.12vw, 1.08rem) !important;
        line-height: 1.5 !important;
        color: #b8c4da !important;
      }
      [data-theme="light"] .quote-summary__client-head > span,
      [data-theme="light"] .quote-summary__client-row > span,
      [data-theme="light"] .quote-summary__row small,
      [data-theme="light"] .quote-summary__total-dop:not(.quote-summary__total-dop--main),
      [data-theme="light"] .quote-cta__note {
        color: #475569 !important;
      }

      [data-theme="light"] .quote-summary__client,
      [data-theme="light"] .quote-summary__row {
        background: #ffffff !important;
        border-color: rgba(15, 23, 42, 0.14) !important;
        box-shadow: 0 6px 18px rgba(15, 23, 42, 0.07) !important;
      }
      [data-theme="light"] .quote-summary__totals {
        background: linear-gradient(155deg, rgba(16, 185, 129, 0.1), #ffffff) !important;
        border-color: rgba(5, 150, 105, 0.45) !important;
      }
      [data-theme="light"] .quote-summary__total-dop--main {
        color: #047857 !important;
      }

      .jcdc-confirm-note i {
        color: #00ff88;
        margin-right: 4px;
      }

      .rep-modal-item__qty {
        font-family: 'Share Tech Mono', monospace !important;
        font-size: 0.78rem !important;
        color: #00f0ff !important;
        background: rgba(0, 240, 255, 0.12) !important;
        border: 1px solid rgba(0, 240, 255, 0.3) !important;
        border-radius: 999px !important;
        padding: 2px 10px !important;
      }

      #repDesmarcarTodoBtn:hover,
      #accDesmarcarTodoBtn:hover {
        border-color: rgba(255, 51, 85, 0.55) !important;
        background: rgba(255, 51, 85, 0.1) !important;
        color: #ff6b84 !important;
      }
      .rep-problem[data-hidden="true"] {
        display: none !important;
      }
      .acc-filters {
        display: flex !important;
        flex-wrap: wrap !important;
        justify-content: center !important;
        align-items: center !important;
        gap: 12px 14px !important;
        margin: 18px auto 26px !important;
        max-width: 960px !important;
      }
              /* Filtros del Paso 2 más compactos (el Paso 1 mantiene su tamaño) */
      .quote-panel[data-panel="2"] .rep-pills,
      .quote-panel[data-panel="2"] .acc-filters {
        gap: 8px 10px !important;
      }
      .quote-panel[data-panel="2"] .rep-pill,
      .quote-panel[data-panel="2"] .acc-filter {
        font-family: 'Rajdhani', sans-serif !important;
        font-size: 0.84rem !important;
        font-weight: 600 !important;
        letter-spacing: 0.03em !important;
        text-transform: none !important;
        padding: 6px 12px !important;
        gap: 6px !important;
      }
      .acc-chosen-list {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 2px;
      }
      .acc-chosen-tag {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 3px 9px;
        border-radius: 999px;
        font-family: 'Share Tech Mono', monospace;
        font-size: 0.74rem;
        background: rgba(0, 255, 136, 0.12);
        border: 1px solid rgba(0, 255, 136, 0.35);
        color: #00ff88;
      }
      .acc-chosen-tag button {
        background: none;
        border: none;
        color: inherit;
        font-size: 0.9rem;
        line-height: 1;
        cursor: pointer;
        padding: 0 2px;
      }
      [data-theme="light"] .acc-chosen-tag {
        background: rgba(16, 185, 129, 0.14);
        border-color: rgba(5, 150, 105, 0.4);
        color: #047857;
      }

      .acc-filter {
        display: inline-flex !important;
        align-items: center !important;
        gap: 8px !important;
        font-family: 'Orbitron', sans-serif !important;
        font-size: 0.78rem !important;
        font-weight: 700 !important;
        letter-spacing: 0.05em !important;
        text-transform: uppercase !important;
        padding: 10px 18px !important;
        border-radius: 999px !important;
        background: rgba(18, 22, 34, 0.88) !important;
        border: 1px solid rgba(0, 240, 255, 0.16) !important;
        color: #b8c4da !important;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.22) !important;
        cursor: pointer !important;
        transition: border-color 0.2s ease, background 0.2s ease, color 0.2s ease, transform 0.2s ease !important;
      }
      .acc-filter:hover {
        transform: translateY(-1px) !important;
        border-color: rgba(0, 240, 255, 0.45) !important;
        background: rgba(0, 240, 255, 0.09) !important;
        color: #f4f7ff !important;
      }
      .acc-filter.active {
        background: linear-gradient(135deg, rgba(0, 240, 255, 0.2), rgba(0, 255, 136, 0.14)) !important;
        border-color: rgba(0, 240, 255, 0.72) !important;
        color: #00f0ff !important;
        box-shadow: 0 0 16px rgba(0, 240, 255, 0.2) !important;
      }
      .rep-block #accSearch,
      #accSearch {
        border-radius: 999px !important;
        padding: 11px 108px 11px 46px !important;
      }
      .acc-grid {
        gap: 20px !important;
        margin-top: 26px !important;
      }
      .acc-item {
        background: linear-gradient(155deg, rgba(22, 26, 38, 0.92), rgba(10, 12, 18, 0.96)) !important;
        border: 1px solid rgba(0, 240, 255, 0.14) !important;
        border-radius: 14px !important;
        padding: 20px !important;
        box-shadow: 0 8px 20px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.05) !important;
      }
      .acc-item:hover {
        border-color: rgba(0, 240, 255, 0.45) !important;
        transform: translateY(-2px) !important;
      }
      .acc-item--on {
        border-color: rgba(0, 255, 136, 0.65) !important;
        background: linear-gradient(155deg, rgba(0, 255, 136, 0.09), rgba(10, 14, 18, 0.96)) !important;
        box-shadow: 0 12px 28px rgba(0, 255, 136, 0.16), inset 0 1px 0 rgba(0, 255, 136, 0.2) !important;
      }
      /* Modo claro de accesorios (filtros + tarjetas) */
      [data-theme="light"] .acc-filter {
        background: #f1f5f9 !important;
        border-color: rgba(15, 23, 42, 0.14) !important;
        color: #334155 !important;
        box-shadow: 0 2px 6px rgba(15, 23, 42, 0.06) !important;
      }
      [data-theme="light"] .acc-filter:hover {
        background: #e2e8f0 !important;
        border-color: rgba(2, 132, 199, 0.45) !important;
        color: #0f172a !important;
      }
      [data-theme="light"] .acc-filter.active {
        background: rgba(2, 132, 199, 0.12) !important;
        border-color: #0284c7 !important;
        color: #0369a1 !important;
        box-shadow: 0 4px 12px rgba(2, 132, 199, 0.14) !important;
      }
      [data-theme="light"] .acc-item {
        background: #ffffff !important;
        border-color: rgba(15, 23, 42, 0.14) !important;
        box-shadow: 0 6px 18px rgba(15, 23, 42, 0.07) !important;
      }
      [data-theme="light"] .acc-item--on {
        background: linear-gradient(155deg, rgba(16, 185, 129, 0.1), #ffffff) !important;
        border-color: rgba(5, 150, 105, 0.55) !important;
      }
      [data-theme="light"] .acc-item__name {
        color: #0f172a !important;
      }
      [data-theme="light"] .acc-item__price {
        color: #0284c7 !important;
      }
      [data-theme="light"] .acc-item--on .acc-item__price {
        color: #047857 !important;
      }
      [data-theme="light"] .acc-qty {
        background: #f1f5f9 !important;
        color: #475569 !important;
      }
      [data-theme="light"] .acc-item--on .acc-qty {
        background: rgba(16, 185, 129, 0.14) !important;
        color: #047857 !important;
        border-color: rgba(5, 150, 105, 0.35) !important;
      }
      [data-theme="light"] .acc-variant {
        background-color: #f8fafc !important;
        color: #0f172a !important;
        border-color: rgba(15, 23, 42, 0.18) !important;
      }
      [data-theme="light"] .acc-btn {
        background: #f1f5f9 !important;
        border-color: rgba(15, 23, 42, 0.16) !important;
        color: #0f172a !important;
      }

      .rep-problem {
        background: linear-gradient(155deg, rgba(22, 26, 38, 0.92), rgba(10, 12, 18, 0.96)) !important;
        border: 1px solid rgba(0, 240, 255, 0.14) !important;
        border-radius: 14px !important;
        box-shadow: 0 8px 20px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.05) !important;
        transition: transform 0.25s ease, border-color 0.25s ease, box-shadow 0.25s ease, background 0.25s ease !important;
      }
      .rep-problem:hover {
        border-color: rgba(0, 240, 255, 0.45) !important;
        box-shadow: 0 12px 28px rgba(0, 0, 0, 0.42), 0 0 18px rgba(0, 240, 255, 0.12) !important;
        transform: translateY(-2px) !important;
      }
      .rep-problem.checked {
        border-color: rgba(0, 255, 136, 0.65) !important;
        background: linear-gradient(155deg, rgba(0, 255, 136, 0.09), rgba(10, 14, 18, 0.96)) !important;
        box-shadow: 0 12px 28px rgba(0, 255, 136, 0.16), inset 0 1px 0 rgba(0, 255, 136, 0.2) !important;
      }
      .rep-problem__name {
        color: #f4f7ff !important;
        font-family: 'Rajdhani', sans-serif !important;
        font-weight: 700 !important;
      }

            /* Garantía y bloque de total estimado */
      .rep-garantia__opts {
        display: flex !important;
        flex-wrap: wrap !important;
        align-items: center !important;
        gap: 10px 12px !important;
        margin-top: 6px !important;
      }
      .rep-garantia-btn {
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        gap: 6px !important;
        width: auto !important;
        min-width: max-content !important;
        white-space: nowrap !important;
        background: rgba(18, 22, 34, 0.88) !important;
        border: 1px solid rgba(0, 240, 255, 0.16) !important;
        border-radius: 999px !important;
        color: #c2cde2 !important;
        font-family: 'Rajdhani', sans-serif !important;
        font-size: 0.96rem !important;
        font-weight: 600 !important;
        line-height: 1.2 !important;
        padding: 9px 16px !important;
        cursor: pointer !important;
        transition: border-color 0.2s ease, background 0.2s ease, color 0.2s ease, transform 0.2s ease !important;
      }
      .rep-garantia-btn:hover {
        border-color: rgba(0, 240, 255, 0.45) !important;
        color: #f4f7ff !important;
        transform: translateY(-1px) !important;
      }
      .rep-garantia-btn.active {
        background: linear-gradient(135deg, rgba(0, 240, 255, 0.2), rgba(0, 255, 136, 0.14)) !important;
        border-color: rgba(0, 240, 255, 0.72) !important;
        color: #00f0ff !important;
        box-shadow: 0 0 14px rgba(0, 240, 255, 0.18) !important;
      }

      .rep-total {
        background: linear-gradient(155deg, rgba(0, 255, 136, 0.09), rgba(10, 14, 18, 0.96)) !important;
        border: 1px solid rgba(0, 255, 136, 0.5) !important;
        border-radius: 14px !important;
        padding: 18px 22px !important;
        box-shadow: 0 10px 26px rgba(0, 255, 136, 0.12), inset 0 1px 0 rgba(0, 255, 136, 0.18) !important;
      }

            /* Modo claro del Paso 2 */
      [data-theme="light"] .rep-doc-btn,
      [data-theme="light"] .rep-problem {
        background: #ffffff !important;
        border-color: rgba(15, 23, 42, 0.14) !important;
        color: #0f172a !important;
        box-shadow: 0 6px 18px rgba(15, 23, 42, 0.07) !important;
      }
      [data-theme="light"] .rep-block {
        background: transparent !important;
        border: none !important;
        border-top: 1px solid rgba(15, 23, 42, 0.1) !important;
        box-shadow: none !important;
      }

      [data-theme="light"] .rep-doc-btn small,
      [data-theme="light"] .rep-block__hint,
      [data-theme="light"] .rep-block .tool-field label {
        color: #475569 !important;
      }
      [data-theme="light"] .rep-block__title,
      [data-theme="light"] .rep-problem__name {
        color: #0f172a !important;
      }
      [data-theme="light"] .rep-block .tool-input,
      [data-theme="light"] #repDesc,
      [data-theme="light"] #genObservaciones {
        background: #f8fafc !important;
        border-color: rgba(15, 23, 42, 0.18) !important;
        color: #0f172a !important;
      }
      [data-theme="light"] .rep-pill,
      [data-theme="light"] .rep-garantia-btn {
        background: #f1f5f9 !important;
        border-color: rgba(15, 23, 42, 0.14) !important;
        color: #334155 !important;
      }
      [data-theme="light"] .rep-pill.active,
      [data-theme="light"] .rep-garantia-btn.active {
        background: rgba(2, 132, 199, 0.12) !important;
        border-color: #0284c7 !important;
        color: #0369a1 !important;
      }

      .svc-include-list {
        list-style: none;
        padding: 0;
        margin: 10px 0 0;
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 10px 14px;
      }
      @media (max-width: 680px) {
        .svc-include-list { grid-template-columns: 1fr; }
      }
      .svc-include-list li {
        display: flex;
        gap: 10px;
        align-items: center;
        padding: 11px 14px;
        background: rgba(0, 255, 136, 0.05);
        border: 1px solid rgba(0, 255, 136, 0.14);
        border-left: 3px solid var(--neon-green, #00ff88);
        border-radius: 8px;
        font-family: 'Rajdhani', sans-serif;
        font-size: 1rem;
        font-weight: 600;
        color: #eef3ff;
        line-height: 1.35;
      }
      .svc-include-list li i { color: var(--neon-green, #00ff88); font-size: 0.85rem; flex-shrink: 0; }
      .svc-field-hint {
        font-family: 'Rajdhani', sans-serif;
        font-size: 0.96rem;
        font-style: normal;
        color: #9aa6be;
        margin: 4px 0 12px;
        letter-spacing: 0.01em;
        line-height: 1.35;
      }
      [data-theme="light"] .svc-field-hint {
        color: #475569;
      }
      .svc-total-breakdown {
        margin-top: 14px; padding: 14px 16px;
        background: rgba(0,240,255,0.03);
        border: 1px solid rgba(0,240,255,0.2);
        border-radius: 8px;
      }
      .svc-total-breakdown__row {
        display: flex; justify-content: space-between; gap: 12px;
        padding: 6px 0; font-size: 0.85rem;
        border-bottom: 1px dashed rgba(255,255,255,0.08);
      }
      .svc-total-breakdown__row:last-of-type { border-bottom: none; }
      .svc-total-breakdown__label { color: var(--text-secondary, #a0a8b8); }
      .svc-total-breakdown__value { font-family: var(--font-mono, monospace); color: var(--text-primary, #f0f0ff); }
      .svc-total-breakdown__row--total {
        padding-top: 10px; margin-top: 6px;
        border-top: 2px solid var(--neon-cyan, #00f0ff);
        border-bottom: none;
        font-weight: 700;
      }
      .svc-total-breakdown__row--total .svc-total-breakdown__label {
        color: var(--neon-cyan, #00f0ff); font-size: 0.9rem;
      }
      .svc-total-breakdown__value--total {
        color: var(--neon-green, #00ff88); font-size: 1.15rem; font-weight: 800;
      }
      .svc-total-breakdown__foot {
        text-align: right; margin-top: 8px;
        font-size: 0.7rem; color: var(--text-muted, #8b93a7);
        font-family: var(--font-mono, monospace);
      }

      /* Paso 2 · Tarjetas de trabajos/servicios: nombre arriba, precio + (- qty +) abajo */
      .rep-problems {
        display: grid !important;
        grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
        gap: 14px !important;
      }
      @media (max-width: 768px) {
        .rep-problems { grid-template-columns: 1fr !important; }
      }
      .rep-problem {
        display: flex !important;
        flex-direction: column !important;
        justify-content: space-between !important;
        align-items: stretch !important;
        gap: 14px !important;
        padding: 16px 18px !important;
      }
      .rep-problem > label {
        display: flex !important;
        align-items: flex-start !important;
        gap: 10px !important;
        width: 100% !important;
        min-width: 0 !important;
        margin: 0 !important;
      }
      .rep-problem__name {
        flex: 1 1 auto !important;
        min-width: 0 !important;
        font-size: clamp(1.12rem, 1.3vw, 1.28rem) !important;
        line-height: 1.35 !important;
        word-break: break-word !important;
      }
      .rep-problem > div[style*="display:inline-flex"] {
        order: 3 !important;
        align-self: flex-end !important;
        margin-left: auto !important;
      }
      .rep-problem__price {
        order: 2 !important;
        align-self: flex-start !important;
        font-size: clamp(1.22rem, 1.4vw, 1.38rem) !important;
        font-weight: 800 !important;
        line-height: 1.2 !important;
      }
      /* Fila inferior unificada (monto izq. / controles der.) */
      .rep-problem::after {
        content: '';
        display: none;
      }
      .rep-problem__footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        width: 100%;
        padding-top: 6px;
        border-top: 1px solid rgba(255, 255, 255, 0.06);
      }

      /* MODO CLARO · Tarjetas de servicios (Paso 1) */
      [data-theme="light"] .svc-card {
        background: #ffffff !important;
        border-color: rgba(15, 23, 42, 0.14) !important;
        box-shadow: 0 6px 18px rgba(15, 23, 42, 0.07) !important;
      }
      [data-theme="light"] .svc-card:hover {
        border-color: rgba(2, 132, 199, 0.45) !important;
        box-shadow: 0 10px 24px rgba(15, 23, 42, 0.12) !important;
      }
      [data-theme="light"] .svc-card.checked {
        background: linear-gradient(145deg, rgba(16, 185, 129, 0.08), #ffffff) !important;
        border-color: rgba(5, 150, 105, 0.55) !important;
      }
      [data-theme="light"] .svc-card__name { color: #0f172a !important; }
      [data-theme="light"] .svc-card__desc { color: #475569 !important; }
      [data-theme="light"] .svc-card__icon {
        background: rgba(2, 132, 199, 0.08) !important;
        border-color: rgba(2, 132, 199, 0.25) !important;
        color: #0284c7 !important;
      }
      [data-theme="light"] .svc-card.checked .svc-card__icon {
        background: rgba(5, 150, 105, 0.12) !important;
        border-color: rgba(5, 150, 105, 0.45) !important;
        color: #059669 !important;
      }

      /* Tipografía ampliada en todos los pasos del cotizador */
      .quote-panel__title { font-size: clamp(1.4rem, 2.2vw, 1.9rem) !important; }
      .quote-panel__help,
      .rep-block__hint { font-size: clamp(1.05rem, 1.25vw, 1.2rem) !important; }
      .rep-block__title { font-size: clamp(1.12rem, 1.4vw, 1.32rem) !important; }
      .rep-pills,
      .acc-filters {
        display: flex !important;
        flex-wrap: wrap !important;
        justify-content: center !important;
        align-items: center !important;
        gap: 10px !important;
      }
      .rep-pill,
      .acc-filter { font-size: clamp(0.95rem, 1.1vw, 1.08rem) !important; }
      .rep-problem__name { font-size: clamp(1.08rem, 1.28vw, 1.24rem) !important; line-height: 1.35 !important; }
      .rep-problem__price { font-size: clamp(1.1rem, 1.3vw, 1.28rem) !important; font-weight: 700 !important; }
      .quote-field__label,
      .quote-field__rate,
      .quote-field__val { font-size: clamp(1.06rem, 1.22vw, 1.22rem) !important; }
      .quote-field__rate {
        color: #00f0ff !important;
        font-family: 'Share Tech Mono', monospace !important;
        white-space: nowrap !important;
        flex-shrink: 0 !important;
      }
      /* 🎨 ESTÉTICA UNIFICADA PASO 3 (Servicios adicionales, igual a Pasos 1 y 2) */
      .quote-panel[data-panel="3"] > .quote-panel__title,
      .quote-panel[data-panel="3"] > .quote-panel__help {
        text-align: center !important;
      }
      .quote-panel[data-panel="3"] > .quote-panel__help {
        margin-bottom: 26px !important;
      }
      .quote-options--extras {
        display: grid !important;
        grid-template-columns: repeat(auto-fill, minmax(290px, 1fr)) !important;
        gap: 20px !important;
        margin-bottom: 24px !important;
      }
      .quote-options--extras .quote-option {
        position: relative !important;
        display: grid !important;
        grid-template-columns: 42px minmax(0, 1fr) !important;
        grid-template-rows: auto auto !important;
        column-gap: 14px !important;
        row-gap: 6px !important;
        align-items: center !important;
        text-align: left !important;
        padding: 22px !important;
        border-radius: 14px !important;
        background: linear-gradient(155deg, rgba(22, 26, 38, 0.92), rgba(10, 12, 18, 0.96)) !important;
        border: 1px solid rgba(0, 240, 255, 0.14) !important;
        box-shadow: 0 8px 20px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.05) !important;
        cursor: pointer !important;
        transition: transform 0.25s ease, border-color 0.25s ease, box-shadow 0.25s ease, background 0.25s ease !important;
      }
      .quote-options--extras .quote-option[data-hidden="true"] { display: none !important; }
      .quote-options--extras .quote-option:hover {
        border-color: rgba(0, 240, 255, 0.45) !important;
        box-shadow: 0 12px 28px rgba(0, 0, 0, 0.42), 0 0 18px rgba(0, 240, 255, 0.12) !important;
        transform: translateY(-3px) !important;
      }
      .quote-options--extras .quote-option.checked {
        border-color: rgba(0, 255, 136, 0.65) !important;
        background: linear-gradient(155deg, rgba(0, 255, 136, 0.09), rgba(10, 14, 18, 0.96)) !important;
        box-shadow: 0 12px 28px rgba(0, 255, 136, 0.16), inset 0 1px 0 rgba(0, 255, 136, 0.2) !important;
      }
      .quote-options--extras .quote-option.checked::after {
        content: '\f00c';
        font-family: 'Font Awesome 6 Free';
        font-weight: 900;
        position: absolute;
        top: 16px;
        right: 16px;
        width: 24px;
        height: 24px;
        border-radius: 50%;
        background: rgba(0, 255, 136, 0.14);
        border: 1px solid rgba(0, 255, 136, 0.35);
        color: #00ff88;
        font-size: 0.85rem;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      }
      .quote-options--extras .quote-option__icon {
        grid-column: 1 !important;
        grid-row: 1 !important;
        width: 42px !important;
        height: 42px !important;
        margin: 0 !important;
        border-radius: 10px !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        background: rgba(0, 240, 255, 0.06) !important;
        border: 1px solid rgba(0, 240, 255, 0.22) !important;
        color: #00f0ff !important;
        font-size: 1.15rem !important;
      }
      .quote-options--extras .quote-option.checked .quote-option__icon {
        background: rgba(0, 255, 136, 0.1) !important;
        border-color: rgba(0, 255, 136, 0.4) !important;
        color: #00ff88 !important;
      }
      .quote-option__name {
        grid-column: 2 !important;
        grid-row: 1 !important;
        padding-right: 28px !important;
        font-family: 'Rajdhani', sans-serif !important;
        font-size: clamp(1.18rem, 1.38vw, 1.32rem) !important;
        font-weight: 700 !important;
        color: #f4f7ff !important;
        line-height: 1.25 !important;
      }
      .quote-option__price {
        grid-column: 2 !important;
        grid-row: 2 !important;
        font-family: 'Share Tech Mono', monospace !important;
        font-size: clamp(1rem, 1.15vw, 1.1rem) !important;
        font-weight: 700 !important;
        color: #00ff88 !important;
      }
      [data-theme="light"] .quote-options--extras .quote-option {
        background: #ffffff !important;
        border-color: rgba(15, 23, 42, 0.14) !important;
        box-shadow: 0 6px 18px rgba(15, 23, 42, 0.07) !important;
      }
      [data-theme="light"] .quote-options--extras .quote-option__name {
        color: #0f172a !important;
      }
      [data-theme="light"] .quote-options--extras .quote-option__price {
        color: #059669 !important;
      }

      .quote-summary__label,
      .quote-summary__value { font-size: clamp(1.05rem, 1.2vw, 1.2rem) !important; }
      #repSearch { font-size: clamp(1rem, 1.15vw, 1.15rem) !important; padding: 11px 14px !important; }
      [data-prob-qty] { font-size: 1.02rem !important; width: 60px !important; height: 34px !important; }
      [data-prob-minus],
      [data-prob-plus] { width: 34px !important; height: 34px !important; font-size: 1.15rem !important; }

      /* MODO CLARO · Accesorios y Reparación (Paso 2) */
      [data-theme="light"] .acc-item {
        background: #ffffff;
        border-color: rgba(15, 23, 42, 0.14);
        box-shadow: 0 6px 18px rgba(15, 23, 42, 0.07);
      }
      [data-theme="light"] .acc-item__name { color: #0f172a; font-size: clamp(1.12rem, 1.3vw, 1.28rem); }
      [data-theme="light"] .acc-item__price { color: #0284c7; font-size: clamp(1.14rem, 1.3vw, 1.28rem); }
      [data-theme="light"] .acc-variant {
        background-color: #f8fafc;
        color: #0f172a;
        border-color: rgba(15, 23, 42, 0.18);
        font-size: 1rem;
      }
      [data-theme="light"] .acc-variant option { background: #ffffff; color: #0f172a; }
      [data-theme="light"] .acc-btn {
        background: #f1f5f9;
        border-color: rgba(15, 23, 42, 0.16);
        color: #0f172a;
      }
      [data-theme="light"] [data-prob-qty] {
        background: #f8fafc !important;
        color: #0f172a !important;
        border-color: rgba(15, 23, 42, 0.22) !important;
      }

      /* Monto abajo a la izquierda y (- / +) abajo a la derecha */
      .rep-problem {
        position: relative !important;
        padding-bottom: 58px !important;
      }
      .rep-problem__price {
        position: absolute !important;
        left: 18px !important;
        bottom: 16px !important;
        margin: 0 !important;
      }
      .rep-problem > div[style*="display:inline-flex"] {
        position: absolute !important;
        right: 18px !important;
        bottom: 14px !important;
        order: unset !important;
        margin-left: 0 !important;
      }
        .rep-problem { cursor: pointer !important; user-select: none; }
      .rep-problem__price { pointer-events: none; }
      [id*="cliente"] label, .rep-client label { font-size: clamp(0.95rem, 1.1vw, 1.08rem) !important; }
      [id*="cliente"] input, [id*="cliente"] textarea { font-size: clamp(1.02rem, 1.15vw, 1.15rem) !important; }
      [data-doc-type] strong, [data-doc-type] .title { font-size: clamp(1.22rem, 1.45vw, 1.42rem) !important; }
      [data-doc-type] small, [data-doc-type] p { font-size: clamp(0.98rem, 1.12vw, 1.1rem) !important; }
      textarea[id*="observ" i] { font-size: clamp(1.05rem, 1.2vw, 1.2rem) !important; line-height: 1.5 !important; }
      /* Contraste reforzado global para Modo Claro en Pasos 1, 2, 3 y 4 */
      [data-theme="light"] .quote-wizard {
        background: #f8fafc !important;
        border-color: rgba(15, 23, 42, 0.14) !important;
        box-shadow: 0 14px 36px rgba(15, 23, 42, 0.08) !important;
      }
      [data-theme="light"] .quote-panel__title,
      [data-theme="light"] .rep-block__title,
      [data-theme="light"] .quote-step.active .quote-step__label {
        color: #0f172a !important;
      }
      [data-theme="light"] .quote-panel__help,
      [data-theme="light"] .rep-block__hint,
      [data-theme="light"] .svc-field-hint,
      [data-theme="light"] .quote-step__label {
        color: #334155 !important;
      }
      [data-theme="light"] .svc-include-list li {
        background: #ecfdf5 !important;
        border: 1px solid rgba(5, 150, 105, 0.35) !important;
        border-left: 4px solid #059669 !important;
        color: #0f172a !important;
      }
      [data-theme="light"] .svc-include-list li i {
        color: #047857 !important;
      }
      [data-theme="light"] .svc-total-breakdown__label {
        color: #334155 !important;
        font-weight: 600 !important;
      }
      [data-theme="light"] .svc-card.checked,
      [data-theme="light"] .rep-problem.checked,
      [data-theme="light"] .quote-options--extras .quote-option.checked,
      [data-theme="light"] .acc-item--on {
        background: #d1fae5 !important;
        border: 2px solid #059669 !important;
        box-shadow: 0 8px 22px rgba(5, 150, 105, 0.18) !important;
      }
      [data-theme="light"] .rep-doc-btn.active {
        background: #e0f2fe !important;
        border: 2px solid #0284c7 !important;
        color: #0c4a6e !important;
      }
      [data-theme="light"] .rep-doc-btn.active small {
        color: #075985 !important;
      }
      [data-theme="light"] .rep-doc-btn--locked {
        background: #fef2f2 !important;
        border: 1.5px solid rgba(220, 38, 38, 0.45) !important;
        color: #7f1d1d !important;
      }
      [data-theme="light"] .rep-doc-btn--locked small {
        color: #991b1b !important;
      }
    `;
    document.head.appendChild(s);
  },

  _updateStdTotal() {

    const self = this;
    const cfg = this.services[this.service];
    if (!cfg || cfg.custom) return;

    const rate = self.RATE_DOP;
    const subtotalBase = cfg.base || 0;
    const desglose = [];
    let subtotalFieldsDOP = 0;

    if (cfg.fields) {
      cfg.fields.forEach(function (f) {
        const qty = self.values[f.id] || 0;
        const unitDOP = Math.round((f.unit || 0) * rate);
        const costDOP = qty * unitDOP;
        subtotalFieldsDOP += costDOP;
        desglose.push({
          label: f.label + ' (' + qty + ' × RD$' + unitDOP.toLocaleString('es-DO') + ')',
          valueDOP: costDOP,
          qty: qty
        });
      });
    }

    const baseDOP = Math.round(subtotalBase * rate);
    const subtotalDOP = baseDOP + subtotalFieldsDOP;


    const tramo = self.garantiaTramos.find(function (t) {
      return t.dias === self.garantiaSeleccionada;
    });
    let garantiaDOP = 0;
    if (tramo && tramo.pct > 0 && self.cobrarGarantia !== false) {
      garantiaDOP = Math.round(subtotalDOP * tramo.pct);
    }


    const totalDOP = subtotalDOP + garantiaDOP;

    const el = document.getElementById('stdTotalValue');
    if (el) el.textContent = 'RD$' + totalDOP.toLocaleString('es-DO');

    const breakdown = document.getElementById('stdTotalBreakdown');
    if (breakdown) {
      const tieneLineas = baseDOP > 0 || garantiaDOP > 0 || desglose.some(function (d) { return d.qty > 0 || d.valueDOP > 0; });
      if (!tieneLineas) {
        breakdown.style.display = 'none';
        breakdown.innerHTML = '';
        return;
      }
      breakdown.style.display = '';
      let html = '';

      if (baseDOP > 0) {
        html += '<div class="svc-total-breakdown__row">';
        html += '  <span class="svc-total-breakdown__label">' + (cfg.baseLabel || 'Base del servicio') + '</span>';
        html += '  <span class="svc-total-breakdown__value">RD$' + baseDOP.toLocaleString('es-DO') + '</span>';
        html += '</div>';
      }
      desglose.forEach(function (d) {
        if (d.qty <= 0 && d.valueDOP <= 0) return;
        html += '<div class="svc-total-breakdown__row">';
        html += '  <span class="svc-total-breakdown__label">' + d.label + '</span>';
        html += '  <span class="svc-total-breakdown__value">RD$' + d.valueDOP.toLocaleString('es-DO') + '</span>';
        html += '</div>';
      });
      if (garantiaDOP > 0) {
        html += '<div class="svc-total-breakdown__row">';
        html += '  <span class="svc-total-breakdown__label">Garantía ' + tramo.label + ' (+' + Math.round(tramo.pct * 100) + '%)</span>';
        html += '  <span class="svc-total-breakdown__value">RD$' + garantiaDOP.toLocaleString('es-DO') + '</span>';
        html += '</div>';
      }
      html += '<div class="svc-total-breakdown__row svc-total-breakdown__row--total">';
      html += '  <span class="svc-total-breakdown__label">TOTAL</span>';
      html += '  <span class="svc-total-breakdown__value svc-total-breakdown__value--total">RD$' + totalDOP.toLocaleString('es-DO') + '</span>';
      html += '</div>';
      breakdown.innerHTML = html;
    }
  },

  _updateExtrasTotal() {
    const el = document.getElementById('extrasTotalValue');
    if (!el) return;
    if (!this.service) { el.textContent = 'RD$0'; return; }
    const calc = this.calculate();
    const totalDOP = Math.round(calc.total || 0);
    el.textContent = 'RD$' + totalDOP.toLocaleString('es-DO');
  },

  updateRepTotal() {
    const self = this;
    let baseTotal = 0;
    const checkboxes = document.querySelectorAll('.rep-problem input[type="checkbox"]:checked');

    checkboxes.forEach(function (input) {
      const row = input.closest('.rep-problem');
      const precio = parseInt(input.getAttribute('data-precio'), 10) || 0;
      const qtyInput = row ? row.querySelector('[data-prob-qty]') : null;
      const qty = Math.max(1, parseInt(qtyInput && qtyInput.value, 10) || 1);
      baseTotal += precio * qty;
    });

    const tramo = self.garantiaTramos.find(function (t) { return parseInt(t.dias, 10) === parseInt(self.garantiaSeleccionada, 10); });
    let garantiaAmount = 0;
    if (tramo && tramo.pct > 0 && self.cobrarGarantia !== false) {
      garantiaAmount = Math.round(baseTotal * tramo.pct);
    }


    const total = baseTotal + garantiaAmount;
    const el = document.getElementById('repTotalValue');
    if (el) el.textContent = 'RD$' + total.toLocaleString('es-DO');
    return total;
  },

  renderUnidadesProblema(row, problemaId) {
    const cfg = window.SOPORTE_CONFIG;
    const prob = (cfg.problemas || []).find(function (p) { return p.id === problemaId; });
    const chk = row ? row.querySelector('input[type="checkbox"]') : null;
    const qtyInp = row ? row.querySelector('[data-prob-qty]') : null;
    let wrap = row ? row.querySelector('.rep-item-units') : null;
    if (!row || !chk || !chk.checked || !prob || !prob.requiereDetallePorUnidad) { if (wrap) wrap.remove(); return; }
    const qty = Math.max(1, parseInt(qtyInp && qtyInp.value, 10) || 1);
    if (!wrap) { wrap = document.createElement('div'); wrap.className = 'rep-item-units'; wrap.style.cssText = 'width:100%;display:flex;flex-direction:column;gap:6px;margin-top:8px;'; row.appendChild(wrap); }
    const prevVals = Array.from(wrap.querySelectorAll('[data-unit-device]')).map(function (i) { return i.value; });
    let html = '';
    for (let i = 0; i < qty; i++) {
      const val = (prevVals[i] || '').replace(/"/g, '&quot;');
      html += '<input type="text" class="tool-input" data-unit-device="' + i + '" placeholder="Equipo #' + (i + 1) + ' (marca / modelo)" value="' + val + '" style="padding:6px 10px;font-size:0.82rem;">';
    }
    wrap.innerHTML = html;
  },

  imprimirTargetica() {
    if (typeof window.JCDC_Targetica === 'undefined' || typeof window.JCDC_Targetica.print !== 'function') {
      if (typeof Toast !== 'undefined') Toast.show('Módulo targetica.js no cargado', 'error', 2500);
      return;
    }

    const rep = this.reparacion;
    if (!rep) return;

    const equipo = (window.SOPORTE_CONFIG.equipos || []).find(function (e) { return e.id === rep.equipo; });

    window.JCDC_Targetica.print({
      numero: rep.numero,
      tipoDoc: rep.tipoDoc,
      estado: rep.estado,
      fechaEmision: rep.fechaEmision,
      garantiaDias: rep.garantia,
      cliente: rep.cliente,
      equipo: equipo ? equipo.label : rep.equipo,
      marca: rep.marca,
      modelo: rep.modelo,
      descripcion: rep.descripcion,
      codigoVC: this.generarCodigoVerificacion(rep.numero, rep.fechaEmision, String(this.updateRepTotal())),
      cantidad: this.cantidadTargeticas || 12
    });
  },

  generarCodigoVerificacion(numDoc, fecha, contenido) {
    const sec = (window.SOPORTE_CONFIG.security && window.SOPORTE_CONFIG.security.docSecret) || 'jcdc';
    const data = numDoc + '|' + fecha + '|' + contenido + '|' + sec;
    let h = 5381;
    for (let i = 0; i < data.length; i++) {
      h = ((h << 5) + h + data.charCodeAt(i)) >>> 0;
    }
    const hex = h.toString(16).toUpperCase().padStart(8, '0');
    return 'VC-' + hex.slice(0, 4) + '-' + hex.slice(4, 8);
  },

  calculate() {
    const self = this;

    // ------------------ ACCESORIOS ------------------
    if (this.service === 'accesorios') {
      const cfg = window.SOPORTE_CONFIG;
      const lines = [];
      let total = 0;

      (cfg.catalogoAccesorios || []).forEach(function (cat) {
        cat.families.forEach(function (fam) {
          fam.variants.forEach(function (v) {
            const qty = parseInt(self.accesorios[v.id], 10) || 0;
            if (qty > 0) {
              const subtotal = qty * v.precio;
              const detAcc = (self.accesoriosDetalles && self.accesoriosDetalles[v.id]) || {};
              const extraTxt = [detAcc.marca, detAcc.nota].filter(Boolean).join(' · ');
              lines.push({
                label: fam.label + ' — ' + v.label,
                sub: qty + ' × RD$' + v.precio.toLocaleString('es-DO') + (extraTxt ? ' · ' + extraTxt : ''),
                value: subtotal
              });
              total += subtotal;
            }

          });
        });
      });

      const subtotalItems = total;
      const extrasDopFijos = {
        docs: 1500,
        certificate: 500,
        onsite: 1000,
        training: 2500,
        respaldo_cloud: 1200,
        monitoreo_247: 1800
      };
      let extrasTotal = 0;
      let urgentPct = 0;
      Object.keys(this.extrasDef).forEach(function (key) {
        if (!self.extras[key]) return;
        const ex = self.extrasDef[key];
        if (ex.percentage) {
          urgentPct = ex.percentage;
        } else {
          const exDop = Object.prototype.hasOwnProperty.call(extrasDopFijos, key)
            ? extrasDopFijos[key]
            : (ex.price || 0);
          extrasTotal += exDop;
          lines.push({ label: ex.label, sub: 'Adicional único (DOP)', value: exDop });
        }
      });

      const tramo = self.garantiaTramos.find(function (t) { return t.dias === self.garantiaSeleccionada; });
      let gAmount = 0;
      if (tramo && tramo.pct > 0) {
        const notaGar = (self.garantiaNota || '').trim();
        if (self.cobrarGarantia !== false) {
          gAmount = Math.round(subtotalItems * tramo.pct);
          lines.push({ label: 'Garantía ' + tramo.label, sub: '+' + Math.round(tramo.pct * 100) + '%' + (notaGar ? ' · ' + notaGar : ''), value: gAmount });
        } else {
          lines.push({ label: 'Garantía ' + tramo.label, sub: notaGar, value: 0 });
        }
      }


      let urgAmount = 0;
      if (urgentPct > 0) {
        urgAmount = Math.round(subtotalItems * urgentPct);
        lines.push({ label: 'Entrega urgente', sub: '+' + Math.round(urgentPct * 100) + '%', value: urgAmount });
      }


      total = subtotalItems + extrasTotal + gAmount + urgAmount;

      return { lines: lines, total: total };
    }

    // ------------------ REPARACIÓN ------------------
    if (this.service === 'reparacion') {
      const calc = this.calcularReparacion();
      const lines = calc.lines;
      let total = calc.total;

      const baseRep = calc.total || 0;
      const extrasDopFijos = {
        docs: 1500,
        certificate: 500,
        onsite: 1000,
        training: 2500,
        respaldo_cloud: 1200,
        monitoreo_247: 1800
      };
      let extrasTotal = 0;
      let urgentPct = 0;
      Object.keys(this.extrasDef).forEach(function (key) {
        if (!self.extras[key]) return;
        const ex = self.extrasDef[key];
        if (ex.percentage) {
          urgentPct = ex.percentage;
        } else {
          const exDop = Object.prototype.hasOwnProperty.call(extrasDopFijos, key)
            ? extrasDopFijos[key]
            : (ex.price || 0);
          extrasTotal += exDop;
          lines.push({ label: ex.label, sub: 'Adicional único (DOP)', value: exDop });
        }
      });

      const tramo = self.garantiaTramos.find(function (t) { return t.dias === self.garantiaSeleccionada; });
      let gAmount = 0;
      if (tramo && tramo.pct > 0) {
        const notaGar = (self.garantiaNota || '').trim();
        if (self.cobrarGarantia !== false) {
          gAmount = Math.round(baseRep * tramo.pct);
          lines.push({ label: 'Garantía ' + tramo.label, sub: '+' + Math.round(tramo.pct * 100) + '%' + (notaGar ? ' · ' + notaGar : ''), value: gAmount });
        } else {
          lines.push({ label: 'Garantía ' + tramo.label, sub: notaGar, value: 0 });
        }
      }


      let urgAmount = 0;
      if (urgentPct > 0) {
        urgAmount = Math.round(baseRep * urgentPct);
        lines.push({ label: 'Entrega urgente', sub: '+' + Math.round(urgentPct * 100) + '%', value: urgAmount });
      }


      total = baseRep + extrasTotal + gAmount + urgAmount;
      return { lines: lines, total: total };
    }

    // ------------------ SERVICIOS NORMALES (100% DOP) ------------------
    const cfg = this.services[this.service];
    if (!cfg) return { lines: [], total: 0 };

    const lines = [];
    const _rateN = self.RATE_DOP;
    const baseDOP = Math.round((cfg.base || 0) * _rateN);
    let subtotalDOP = baseDOP;


    if (baseDOP > 0) {
      lines.push({ label: (cfg.baseLabel || cfg.label + ' · base'), value: baseDOP });
    }

    (cfg.fields || []).forEach(function (f) {
      const qty = self.values[f.id] || 0;
      const unitDOP = Math.round((f.unit || 0) * _rateN);
      const costDOP = qty * unitDOP;
      subtotalDOP += costDOP;
      lines.push({
        label: f.label,
        sub: qty + ' × RD$' + unitDOP.toLocaleString('es-DO'),
        value: costDOP
      });
    });

    const extrasDopFijos = {
      docs: 1500,
      certificate: 500,
      onsite: 1000,
      training: 2500,
      respaldo_cloud: 1200,
      monitoreo_247: 1800
    };

    let extrasTotalDOP = 0;
    let urgentPct = 0;
    Object.keys(this.extrasDef).forEach(function (key) {
      if (!self.extras[key]) return;
      const ex = self.extrasDef[key];
      if (ex.percentage) {
        urgentPct = ex.percentage;
      } else {
        const exDop = extrasDopFijos[key] !== undefined ? extrasDopFijos[key] : (ex.price || 0);
        extrasTotalDOP += exDop;
        lines.push({ label: ex.label, sub: 'Adicional único (DOP)', value: exDop });
      }
    });

    const tramo = self.garantiaTramos.find(function (t) { return t.dias === self.garantiaSeleccionada; });
    let gAmountDOP = 0;
    if (tramo && tramo.pct > 0) {
      const notaGar = (self.garantiaNota || '').trim();
      if (self.cobrarGarantia !== false) {
        gAmountDOP = Math.round(subtotalDOP * tramo.pct);
        lines.push({ label: 'Garantía ' + tramo.label, sub: '+' + Math.round(tramo.pct * 100) + '%' + (notaGar ? ' · ' + notaGar : ''), value: gAmountDOP });
      } else {
        lines.push({ label: 'Garantía ' + tramo.label, sub: notaGar, value: 0 });
      }
    }



    let urgAmountDOP = 0;
    if (urgentPct > 0) {
      urgAmountDOP = Math.round(subtotalDOP * urgentPct);
      lines.push({ label: 'Entrega urgente', sub: '+' + Math.round(urgentPct * 100) + '%', value: urgAmountDOP });
    }


    const totalDOP = subtotalDOP + extrasTotalDOP + gAmountDOP + urgAmountDOP;

    return { lines: lines, total: totalDOP, moneda: 'DOP' };
  },

  _getProblemasMarcados() {
    const cfg = window.SOPORTE_CONFIG || {};
    const out = [];
    document.querySelectorAll('.rep-problem input[type="checkbox"]:checked').forEach(function (input) {
      const row = input.closest('.rep-problem');
      const prob = (cfg.problemas || []).find(function (p) { return p.id === input.value; });
      if (!prob) return;
      const qtyInput = row ? row.querySelector('[data-prob-qty]') : null;
      const qty = Math.max(1, parseInt(qtyInput && qtyInput.value, 10) || 1);
      out.push({ id: prob.id, label: prob.label, precio: prob.precio, qty: qty });
    });
    return out;
  },

  _setCantidadProblema(problemaId, nuevaQty) {
    const row = document.querySelector('.rep-problem[data-problema="' + problemaId + '"]');
    if (!row) return;
    const chk = row.querySelector('input[type="checkbox"]');
    const qtyInp = row.querySelector('[data-prob-qty]');
    const subEl = row.querySelector('[data-prob-subtotal]');
    const precio = chk ? (parseInt(chk.getAttribute('data-precio'), 10) || 0) : 0;

    const qty = Math.max(1, Math.min(99, parseInt(nuevaQty, 10) || 1));
    if (qtyInp) qtyInp.value = qty;
    if (chk && !chk.checked) {
      chk.checked = true;
      row.classList.add('checked');
    }
    if (subEl) subEl.textContent = 'RD$' + precio.toLocaleString('es-DO');
    const badgeEl = row.querySelector('[data-prob-badge="' + problemaId + '"]');
    if (badgeEl) {
      const isChecked = !!(chk && chk.checked);
      badgeEl.textContent = 'x' + qty;
      badgeEl.style.display = isChecked ? 'inline-flex' : 'none';
    }

    if (this.reparacion) {
      this.reparacion.problemas = Array.from(document.querySelectorAll('.rep-problem input[type="checkbox"]:checked'))
        .map(function (i) { return i.value; });
    }
    this.updateRepTotal();
  },
    abrirModalGarantiaAdmin(tramo) {
    const self = this;
    return new Promise(function (resolve) {
      const overlay = document.createElement('div');
      overlay.className = 'pwd-overlay';
      const pctTxt = '+' + Math.round((tramo.pct || 0) * 100) + '%';
      const notaPrev = (self.garantiaNota || '').replace(/"/g, '&quot;');

      overlay.innerHTML =
        '<div class="pwd-modal" role="dialog" aria-modal="true" style="max-width:480px;width:92vw;">' +
        '  <h3 class="pwd-modal__title">GARANTÍA · ' + String(tramo.label || '').toUpperCase() + '</h3>' +
        '  <p class="pwd-modal__desc">¿Deseas sumar el recargo (' + pctTxt + ') al total de esta factura o dejarla incluida sin costo?</p>' +
        '  <div class="tool-field" style="margin:14px 0 18px;text-align:left;">' +
        '    <label for="garAdminNotaInput">Detalle opcional (solo sale en la factura si escribes algo)</label>' +
        '    <input type="text" id="garAdminNotaInput" class="tool-input" placeholder="Ej: Cubre mano de obra y tarjeta instalada..." value="' + notaPrev + '">' +
        '  </div>' +
        '  <div class="pwd-modal__actions" style="display:flex;gap:10px;flex-wrap:wrap;justify-content:flex-end;">' +
        '    <button type="button" class="pwd-btn pwd-btn--ghost" data-gar-choice="no">No sumar (RD$0)</button>' +
        '    <button type="button" class="pwd-btn pwd-btn--primary" data-gar-choice="si">Sí, sumar ' + pctTxt + '</button>' +
        '  </div>' +
        '</div>';

      document.body.appendChild(overlay);
      document.body.classList.add('jcdc-modal-open');

      const notaEl = overlay.querySelector('#garAdminNotaInput');
      function cerrar(cobrar) {
        self.cobrarGarantia = cobrar;
        self.garantiaNota = ((notaEl && notaEl.value) || '').trim();
        document.body.classList.remove('jcdc-modal-open');
        overlay.remove();
        resolve(true);
      }

      overlay.querySelector('[data-gar-choice="no"]').addEventListener('click', function () { cerrar(false); });
      overlay.querySelector('[data-gar-choice="si"]').addEventListener('click', function () { cerrar(true); });
    });
  },


  abrirModalDetalleAccesorios(elegidos) {
    const self = this;
    self.accesoriosDetalles = self.accesoriosDetalles || {};
    return new Promise(function (resolve) {
      const overlay = document.createElement('div');
      overlay.className = 'pwd-overlay';


      let itemsHtml = '';
      elegidos.forEach(function (item) {
        const prev = self.accesoriosDetalles[item.id] || {};
        const lbl = (item.label || '').toLowerCase();
        let marcas = ['Kingston', 'Crucial', 'Corsair', 'ADATA', 'SanDisk', 'Western Digital', 'Seagate', 'Samsung', 'HP', 'Dell', 'Lenovo', 'ASUS', 'TP-Link', 'Ubiquiti', 'MikroTik', 'Hikvision', 'Dahua', 'APC', 'Forza', 'Energizer', 'Duracell', 'Genérica'];
        if (/ram|memoria/.test(lbl)) {
          marcas = ['Kingston', 'Crucial', 'Corsair', 'ADATA', 'G.Skill', 'TeamGroup', 'Lexar', 'Patriot', 'Samsung', 'SK Hynix', 'Micron', 'Genérica'];
        } else if (/ssd|disco|nvme|sata/.test(lbl)) {
          marcas = ['Kingston', 'Crucial', 'Samsung', 'Western Digital', 'SanDisk', 'ADATA', 'Lexar', 'Seagate', 'TeamGroup', 'PNY', 'Sabrent', 'Genérica'];
        } else if (/pila|cmos|pasta/.test(lbl)) {
          marcas = ['Energizer', 'Duracell', 'Panasonic', 'Maxell', 'Sony', 'Arctic', 'Noctua', 'Cooler Master', 'Thermal Grizzly', 'Corsair', 'Genérica'];
        } else if (/cargador|fuente/.test(lbl)) {
          marcas = ['HP', 'Dell', 'Lenovo', 'ASUS', 'Acer', 'Apple', 'Corsair', 'EVGA', 'Seasonic', 'Cooler Master', 'Thermaltake', 'Gigabyte', 'Genérica'];
        } else if (/rj45|keystone|balun|cctv|bater[ií]a|ups/.test(lbl)) {
          marcas = ['Nexxt', 'Panduit', 'Siemon', 'TP-Link', 'Ubiquiti', 'Hikvision', 'Dahua', 'APC', 'Forza', 'CyberPower', 'CDP', 'Tripp Lite', 'Genérica'];
        }

        let opts = '<option value="">— Marca (opcional) —</option>';
        marcas.forEach(function (m) {
          const sel = (prev.marca === m) ? ' selected' : '';
          opts += '<option value="' + m + '"' + sel + '>' + m + '</option>';
        });

        itemsHtml += '<div class="rep-modal-item" data-acc-modal-item="' + item.id + '">';
        itemsHtml += '  <div class="rep-modal-item__head">';
        itemsHtml += '    <strong class="rep-modal-item__title">' + item.label + '</strong>';
        itemsHtml += '    <span class="rep-modal-item__qty">×' + item.qty + '</span>';
        itemsHtml += '  </div>';
        itemsHtml += '  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;">';
        itemsHtml += '    <select class="tool-input" data-acc-det-marca="' + item.id + '">' + opts + '</select>';
        itemsHtml += '    <input type="text" class="tool-input" data-acc-det-nota="' + item.id + '" placeholder="Especificación opcional (ej: 3200 MHz, CL22, NVMe Gen4, modelo...)" value="' + (prev.nota || '').replace(/"/g, '&quot;') + '">';
        itemsHtml += '  </div>';
        itemsHtml += '</div>';
      });

      overlay.innerHTML =
        '<div class="pwd-modal pwd-modal--detail" role="dialog" aria-modal="true">' +
        '  <h3 class="pwd-modal__title">DETALLE DE REPUESTOS Y ACCESORIOS</h3>' +
        '  <p class="pwd-modal__desc">Todos los campos son opcionales. Puedes anotar marca, frecuencia (MHz/GHz), capacidad o modelo, o continuar directo.</p>' +
        '  <div style="margin:14px 0 22px;">' + itemsHtml + '</div>' +
        '  <div class="pwd-modal__actions" style="display:flex;justify-content:flex-end;gap:12px;">' +
        '    <button type="button" class="pwd-btn pwd-btn--ghost" data-acc-cancel>Cancelar</button>' +
        '    <button type="button" class="pwd-btn pwd-btn--primary" data-acc-ok>Continuar</button>' +
        '  </div>' +
        '</div>';

      document.body.appendChild(overlay);
      document.body.classList.add('jcdc-modal-open');

      function cerrar(ok) {
        document.body.classList.remove('jcdc-modal-open');
        overlay.remove();
        resolve(ok);
      }

      overlay.querySelector('[data-acc-cancel]').addEventListener('click', function () {
        cerrar(false);
      });

      overlay.querySelector('[data-acc-ok]').addEventListener('click', function () {
        elegidos.forEach(function (item) {
          const mEl = overlay.querySelector('[data-acc-det-marca="' + item.id + '"]');
          const nEl = overlay.querySelector('[data-acc-det-nota="' + item.id + '"]');
          const marca = ((mEl && mEl.value) || '').trim();
          const nota = ((nEl && nEl.value) || '').trim();
          if (marca || nota) {
            self.accesoriosDetalles[item.id] = { marca: marca, nota: nota };
          } else {
            delete self.accesoriosDetalles[item.id];
          }
        });
        cerrar(true);
      });
    });
  },


  abrirModalDetalleReparacion(marcados) {
    this._inyectarEstilosModal();
    const rep = this.reparacion || (this.reparacion = {});
    rep.detallesPorProblema = rep.detallesPorProblema || {};
    const eqGeneralMarca = (rep.marca || '').trim();
    const eqGeneralModelo = (rep.modelo || '').trim();

    return new Promise(function (resolve) {
      const overlay = document.createElement('div');
      overlay.className = 'pwd-overlay';

      let itemsHtml = '';
      marcados.forEach(function (item) {
        const prevList = Array.isArray(rep.detallesPorProblema[item.id]) ? rep.detallesPorProblema[item.id] : [];
        itemsHtml += '<div class="rep-modal-item" data-modal-prob="' + item.id + '">';
        itemsHtml += '  <div class="rep-modal-item__head">';
        itemsHtml += '    <strong class="rep-modal-item__title">' + item.label + '</strong>';
        itemsHtml += '    <span class="rep-modal-item__qty">×' + item.qty + '</span>';
        itemsHtml += '  </div>';


        const marcasPorServicio = {
          'instalacion-office': ['Microsoft 365 / Office', 'HP', 'Dell', 'Lenovo', 'ASUS', 'Acer', 'Apple', 'MSI', 'Toshiba', 'Samsung', 'Huawei'],
          'os-reinstall': ['HP', 'Dell', 'Lenovo', 'ASUS', 'Acer', 'Apple', 'MSI', 'Toshiba', 'Samsung', 'Gateway', 'Chuwi'],
          'respaldo-datos': ['Western Digital', 'Seagate', 'Kingston', 'SanDisk', 'Crucial', 'ADATA', 'Samsung SSD', 'Toshiba'],
          'cambio-bateria': ['HP', 'Dell', 'Lenovo', 'ASUS', 'Acer', 'Apple', 'MSI', 'Toshiba', 'Samsung'],
          'reparacion-bisagra': ['HP', 'Dell', 'Lenovo', 'ASUS', 'Acer', 'MSI', 'Toshiba', 'Lenovo ThinkPad', 'Dell Latitude'],
          'ciss-setup': ['Epson EcoTank', 'Canon MegaTank', 'HP Smart Tank', 'Brother Tank'],
          'laserjet-setup': ['HP LaserJet Pro', 'HP Color LaserJet', 'HP LaserJet Tank', 'Brother HL / MFC', 'Canon imageCLASS', 'Epson EcoTank', 'Epson WorkForce', 'Ricoh', 'Lexmark', 'Xerox', 'Kyocera'],
          'tv-32-base': ['Samsung', 'LG', 'Sony', 'TCL', 'Hisense', 'Roku', 'RCA', 'Panasonic', 'Philips', 'Vizio', 'Insignia', 'Aiwa'],
          'abanico-pared': ['Sanyo', 'Lasko', 'Frigidaire', 'Honeywell', 'Samurai', 'Oster', 'RCA', 'General Electric', 'KDK', 'IMUSA', 'Black+Decker', 'NK'],
          'abanico-techo': ['Sanyo', 'Hunter', 'Hampton Bay', 'Harbor Breeze', 'Westinghouse', 'Lasko', 'RCA', 'Fanimation', 'Monte Carlo', 'Kichler'],
          'abanico-pedestal': ['Sanyo', 'Lasko', 'Frigidaire', 'Honeywell', 'Samurai', 'Oster', 'RCA', 'IMUSA', 'Black+Decker', 'NK']
        };
        const cfgProb = ((window.SOPORTE_CONFIG || {}).problemas || []).find(function (p) { return p.id === item.id; });
        const catKey = (cfgProb && cfgProb.cat) || rep.equipo || 'otro';
        const labelLower = (item.label || '').toLowerCase();
        let marcasPorTexto = null;
        if (/abanico|ventilador/.test(labelLower)) {
          marcasPorTexto = [
            'Sanyo', 'Lasko', 'Hunter', 'Hampton Bay', 'Harbor Breeze', 'Westinghouse',
            'Frigidaire', 'Honeywell', 'Samurai', 'Oster', 'RCA', 'KDK', 'IMUSA',
            'Black+Decker', 'NK', 'General Electric', 'Midea', 'Taurus', 'Bionaire',
            'Holmes', 'Vornado', 'Fanimation', 'Monte Carlo', 'Kichler', 'Duracraft',
            'Premier', 'Daewoo', 'Whirlpool', 'Sankey', 'Otra'
          ];
        } else if (/\btv\b|televisor|smart tv/.test(labelLower) || (/pantalla/.test(labelLower) && !/laptop/.test(labelLower))) {
          marcasPorTexto = [
            'Samsung', 'LG', 'Sony', 'TCL', 'Hisense', 'Roku', 'RCA', 'Panasonic',
            'Philips', 'Vizio', 'Insignia', 'Aiwa', 'Sharp', 'Toshiba', 'JVC',
            'Sankey', 'Premier', 'Hyundai', 'Daewoo', 'Kalley', 'Challenger',
            'Onn', 'Element', 'Westinghouse', 'Sceptre', 'Xiaomi', 'Otra'
          ];
        } else if (/impresora|cabezal|tinta|almohadilla|ciss|l[aá]ser|fusor|rodillo|encoder/.test(labelLower)) {
          marcasPorTexto = [
            'Epson EcoTank', 'Epson WorkForce', 'Epson L-Series',
            'Canon MegaTank', 'Canon PIXMA', 'Canon imageCLASS',
            'HP Smart Tank', 'HP DeskJet', 'HP OfficeJet', 'HP LaserJet',
            'Brother InkBenefit', 'Brother HL', 'Brother MFC', 'Brother DCP',
            'Ricoh', 'Lexmark', 'Xerox', 'Kyocera', 'Konica Minolta', 'Sharp',
            'Samsung', 'Pantum', 'OKI', 'Zebra', 'Bixolon', 'Star Micronics', '3nStar', 'Otra'
          ];
        } else if (/c[aá]mara|cctv|dvr|nvr|balun/.test(labelLower)) {
          marcasPorTexto = [
            'Hikvision', 'HiLook', 'Dahua', 'IMOU', 'EZVIZ', 'Uniview',
            'TP-Link Tapo', 'TP-Link VIGI', 'Ubiquiti UniFi Protect', 'Axis', 'Bosch',
            'Hanwha Wisenet', 'Reolink', 'Amcrest', 'Lorex', 'Swann', 'ZKTeco',
            'Provision-ISR', 'Tiandy', 'Tuya Smart', 'Otra'
          ];
        } else if (/router|vlan|vpn|wifi|mesh|access point|switch|rack|patch|utp|cat6|red\b/.test(labelLower)) {
          marcasPorTexto = [
            'Cisco', 'MikroTik', 'Ubiquiti UniFi', 'Ubiquiti EdgeMAX',
            'TP-Link', 'TP-Link Omada', 'TP-Link Deco',
            'Fortinet FortiGate', 'Aruba', 'HPE', 'D-Link', 'Netgear', 'Linksys',
            'ASUS', 'Tenda', 'Mercusys', 'Huawei', 'ZTE', 'Juniper', 'Ruckus',
            'Cambium', 'Grandstream', 'Ruijie', 'Reyee', 'Nexxt', 'Panduit', 'Siemon', 'Otra'
          ];
        } else if (/\bnas\b|servidor|raid|proxmox|hyper-v|esxi/.test(labelLower)) {
          marcasPorTexto = [
            'Dell PowerEdge', 'HPE ProLiant', 'Lenovo ThinkSystem', 'Synology',
            'QNAP', 'Asustor', 'TerraMaster', 'Western Digital My Cloud',
            'Supermicro', 'IBM System x', 'Cisco UCS', 'Fujitsu', 'Intel NUC',
            'Servidor ensamblado', 'Otra'
          ];
        } else if (/\bups\b|inversor|bater[ií]a.*ups|voltaje|regleta/.test(labelLower)) {
          marcasPorTexto = [
            'APC', 'CyberPower', 'Tripp Lite', 'Eaton', 'Forza', 'CDP',
            'Koblenz', 'Sola Basic', 'Vica', 'Trace', 'Xantrex', 'Magnum Energy',
            'OutBack Power', 'Victron Energy', 'Growatt', 'Deye', 'Must', 'Powest',
            'Trojan', 'Interstate', 'LTH', 'Otra'
          ];
        } else if (/laptop|\bpc\b|disco|hdd|ssd|nvme|sata|caddy|ram|cmos|bios|uefi|cooler|ventilador|bocina|webcam|fuente|psu|gr[aá]fica|gpu|procesador|cpu|refrigeraci[oó]n|placa|motherboard|gabinete|teclado|bisagra|carga|windows|office|virus|correo|driver|software|nube|datos|pantalla.*laptop/.test(labelLower)) {
          marcasPorTexto = [
            'HP Pavilion', 'HP ProBook', 'HP EliteBook', 'HP Victus', 'HP Envy', 'HP Spectre', 'HP Omen', 'HP Stream',
            'Dell Inspiron', 'Dell Latitude', 'Dell Vostro', 'Dell XPS', 'Dell Precision', 'Dell G-Series',
            'Lenovo IdeaPad', 'Lenovo ThinkPad', 'Lenovo ThinkBook', 'Lenovo Legion', 'Lenovo Yoga', 'Lenovo LOQ',
            'ASUS VivoBook', 'ASUS ZenBook', 'ASUS TUF', 'ASUS ROG', 'ASUS ExpertBook',
            'Acer Aspire', 'Acer Nitro', 'Acer Swift', 'Acer TravelMate', 'Acer Predator',
            'Apple MacBook Air', 'Apple MacBook Pro', 'Apple iMac', 'Apple Mac mini',
            'MSI', 'Toshiba', 'Dynabook', 'Samsung Galaxy Book', 'Huawei MateBook',
            'Microsoft Surface', 'LG Gram', 'Gateway', 'Chuwi', 'Gigabyte',
            'Razer', 'Alienware', 'Intel', 'AMD', 'Kingston', 'Crucial',
            'Western Digital', 'Seagate', 'SanDisk', 'ADATA', 'Corsair',
            'PC ensamblada', 'Microsoft 365', 'Microsoft Office', 'Otra'
          ];
        }

        const fallbackMarcas = ((window.SOPORTE_CONFIG || {}).marcas || {})[catKey] || ['HP', 'Dell', 'Lenovo', 'Epson', 'Samsung', 'LG', 'Otra'];
        const listaMarcas = marcasPorTexto || marcasPorServicio[item.id] || fallbackMarcas;


        for (let i = 0; i < item.qty; i++) {
          const prev = prevList[i] || {};
          const mVal = (prev.marca || '').replace(/"/g, '&quot;');
          const modVal = (prev.modelo || '').replace(/"/g, '&quot;');
          const detVal = (prev.detalle || '').replace(/"/g, '&quot;');
          let opts = '<option value="">Selecciona marca...</option>';
          listaMarcas.forEach(function (mk) {
            const sel = (mk.toLowerCase() === (prev.marca || '').toLowerCase()) ? ' selected' : '';
            opts += '<option value="' + mk + '"' + sel + '>' + mk + '</option>';
          });
          itemsHtml += '  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px;margin-top:10px;padding:12px;border-radius:10px;background:rgba(255,255,255,0.02);border:1px solid rgba(255,255,255,0.07);">';
          itemsHtml += '    <select class="tool-input" data-unit-marca-sel="' + i + '" style="padding:10px 12px;font-size:0.88rem;">' + opts + '</select>';
          itemsHtml += '    <input type="text" class="tool-input" data-unit-marca="' + i + '" placeholder="Marca manual (si no está)" value="' + mVal + '" style="padding:10px 12px;font-size:0.88rem;">';
          itemsHtml += '    <input type="text" class="tool-input" data-unit-modelo="' + i + '" placeholder="Modelo / serie" value="' + modVal + '" style="padding:10px 12px;font-size:0.88rem;">';
          itemsHtml += '    <input type="text" class="tool-input" data-unit-detalle="' + i + '" placeholder="Detalle (ej: 43 pulg., pared, Win 11)" value="' + detVal + '" style="padding:10px 12px;font-size:0.88rem;">';
          itemsHtml += '  </div>';
        }
        itemsHtml += '</div>';
      });

      overlay.innerHTML =
        '<div class="pwd-modal pwd-modal--detail" role="dialog" aria-modal="true">' +
        '  <h3 class="pwd-modal__title">DETALLE DE EQUIPOS</h3>' +
        '  <p class="pwd-modal__desc">Indica marca, modelo o referencia de cada trabajo marcado.</p>' +
        '  <div id="repModalItems">' + itemsHtml + '</div>' +
        '  <p class="pwd-modal__error" id="repModalError"></p>' +
        '  <div class="pwd-modal__actions">' +
        '    <button type="button" class="pwd-btn pwd-btn--ghost" id="repModalCancel">Volver</button>' +
        '    <button type="button" class="pwd-btn pwd-btn--primary" id="repModalOk">Guardar y continuar</button>' +
        '  </div>' +
        '  <button type="button" class="pwd-modal__close" id="repModalClose" aria-label="Cerrar">×</button>' +
        '</div>';

      document.body.appendChild(overlay);
      document.body.classList.add('jcdc-modal-open');

      function cerrar(res) {
        document.body.classList.remove('jcdc-modal-open');
        overlay.classList.add('pwd-overlay--closing');
        setTimeout(function () { overlay.remove(); }, 200);
        resolve(res);
      }

      overlay.querySelectorAll('[data-copy-general]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          const box = btn.closest('[data-modal-prob]');
          if (!box) return;
          box.querySelectorAll('[data-unit-marca]').forEach(function (inp) {
            if (!inp.value.trim() && eqGeneralMarca) inp.value = eqGeneralMarca;
          });
          box.querySelectorAll('[data-unit-modelo]').forEach(function (inp) {
            if (!inp.value.trim() && eqGeneralModelo) inp.value = eqGeneralModelo;
          });
        });
      });

      overlay.querySelector('#repModalOk').addEventListener('click', function () {
        const boxes = overlay.querySelectorAll('[data-modal-prob]');
        let faltan = false;
        const nuevoMapa = {};

        boxes.forEach(function (box) {
          const pid = box.getAttribute('data-modal-prob');
          const selects = Array.from(box.querySelectorAll('[data-unit-marca-sel]'));
          const marcas = Array.from(box.querySelectorAll('[data-unit-marca]'));
          const modelos = Array.from(box.querySelectorAll('[data-unit-modelo]'));
          const lista = [];
          const detalles = Array.from(box.querySelectorAll('[data-unit-detalle]'));
          for (let i = 0; i < marcas.length; i++) {
            const manual = marcas[i].value.trim();
            const selVal = selects[i] ? selects[i].value.trim() : '';
            const m = manual || (selVal && selVal !== 'Otra' ? selVal : '');
            const mod = modelos[i] ? modelos[i].value.trim() : '';
            const det = detalles[i] ? detalles[i].value.trim() : '';
            if (!m && !mod && !det) faltan = true;
            lista.push({ marca: m, modelo: mod, detalle: det });
          }
          nuevoMapa[pid] = lista;
        });

        if (faltan) {
          const err = overlay.querySelector('#repModalError');
          if (err) err.textContent = 'Completa marca o modelo en cada unidad.';
          return;
        }

        rep.detallesPorProblema = nuevoMapa;
        cerrar(true);
      });

      overlay.querySelector('#repModalCancel').addEventListener('click', function () { cerrar(false); });
      overlay.querySelector('#repModalClose').addEventListener('click', function () { cerrar(false); });
      overlay.addEventListener('click', function (e) { if (e.target === overlay) cerrar(false); });
    });
  },

  calcularReparacion() {
    const cfg = window.SOPORTE_CONFIG || {};
    const self = this;
    const lines = [];
    let total = 0;
    const rep = self.reparacion || {};
    const eqId = rep.equipo;
    const equipo = (cfg.equipos || []).find(function (e) { return e.id === eqId; });
    const equipoLabel = (eqId && eqId !== 'all' && equipo) ? equipo.label : 'Equipo general';
    const mapa = rep.detallesPorProblema || {};

    document.querySelectorAll('.rep-problem input[type="checkbox"]:checked').forEach(function (input) {
      const row = input.closest('.rep-problem');
      const problema = (cfg.problemas || []).find(function (p) { return p.id === input.value; });
      if (!problema) return;

      const qtyInput = row ? row.querySelector('[data-prob-qty]') : null;
      const qty = Math.max(1, parseInt(qtyInput && qtyInput.value, 10) || 1);
      const subtotal = problema.precio * qty;

      const units = Array.isArray(mapa[problema.id]) ? mapa[problema.id] : [];
      const unitsTxt = units
        .map(function (u, idx) {
          const base = [u.marca, u.modelo].filter(Boolean).join(' ').trim();
          const txt = u.detalle ? (base ? base + ' (' + u.detalle + ')' : u.detalle) : base;
          return txt ? ('#' + (idx + 1) + ': ' + txt) : '';
        })
        .filter(Boolean)
        .join(' | ');

      const baseEq = [equipoLabel, rep.marca, rep.modelo].filter(Boolean).join(' · ');
      const sub = unitsTxt ? unitsTxt : baseEq;

      lines.push({
        label: problema.label + (qty > 1 ? ' (×' + qty + ')' : ''),
        sub: sub,
        value: subtotal
      });
      total += subtotal;
    });

    return { lines: lines, total: total };
  },

  _buildClienteHeaderHTML(esFactura, numero, cliente, fechaEmision, fechaVencimiento, diasValidez, equipo, marca, modelo) {
    let html = '';
    html += '<div class="quote-summary__client' + (esFactura ? ' quote-summary__client--factura' : '') + '">';
    html += '  <div class="quote-summary__client-head">';
    html += '    <i class="fa-solid fa-' + (esFactura ? 'file-invoice-dollar' : 'file-invoice') + '"></i>';
    html += '    <strong>' + (esFactura ? 'FACTURA' : 'COTIZACIÓN') + '</strong>';
    if (numero && numero !== '—') html += '    <span>' + numero + '</span>';
    html += '  </div>';
    html += '  <div class="quote-summary__client-row"><span>Cliente:</span><strong>' + (cliente.nombre || '—') + '</strong></div>';
    if (cliente.cedula) html += '  <div class="quote-summary__client-row"><span>Cédula/RNC:</span><strong>' + cliente.cedula + '</strong></div>';
    if (cliente.telefono) html += '  <div class="quote-summary__client-row"><span>Teléfono:</span><strong>' + cliente.telefono + '</strong></div>';
    if (cliente.email) html += '  <div class="quote-summary__client-row"><span>Email:</span><strong>' + cliente.email + '</strong></div>';
    if (equipo) {
      const eqList = (window.SOPORTE_CONFIG.equipos || []);
      const eqObj = eqList.find(function (e) { return e.id === equipo; });
      html += '  <div class="quote-summary__client-row"><span>Equipo:</span><strong>' + (eqObj ? eqObj.label : equipo) + (marca ? ' ' + marca : '') + (modelo ? ' ' + modelo : '') + '</strong></div>';
    }
    if (fechaEmision) html += '  <div class="quote-summary__client-row"><span>Emisión:</span><strong>' + fechaEmision + '</strong></div>';
    if (!esFactura && fechaVencimiento) {
      html += '  <div class="quote-summary__client-row"><span>Válida hasta:</span><strong>' + fechaVencimiento + ' (' + diasValidez + ' días)</strong></div>';
    }
    html += '</div>';
    return html;
  },

  renderSummary() {
    const calc = this.calculate();
    const lines = calc.lines;
    const total = calc.total;
    const isReparacion = this.service === 'reparacion';
    const dop = Math.round(total || 0);

    let html = '';

    if (isReparacion && this.reparacion) {
      const r = this.reparacion;
      const esFactura = r.tipoDoc === 'factura';
      html += this._buildClienteHeaderHTML(
        esFactura, r.numero, r.cliente, r.fechaEmision,
        r.fechaVencimiento, r.diasValidez, r.equipo, r.marca, r.modelo
      );
    } else {
      const doc = this.documento;
      const esFactura = doc.tipoDoc === 'factura';
      const fechaEmision = new Date().toISOString().slice(0, 10);
      html += this._buildClienteHeaderHTML(
        esFactura, '—', doc.cliente, fechaEmision, '', this.diasValidez, '', '', ''
      );
    }

    if (!lines.length) {
      html += '<div class="quote-summary__row"><span class="quote-summary__label">Sin elementos seleccionados</span></div>';
    }

    lines.forEach(function (l) {
      const sub = l.sub ? '<small>' + l.sub + '</small>' : '';
      const valueDOP = Math.round(l.value || 0);
      const price = 'RD$' + valueDOP.toLocaleString('es-DO');
      html += '<div class="quote-summary__row">';
      html += '  <span class="quote-summary__label">' + l.label + sub + '</span>';
      html += '  <span class="quote-summary__value">' + price + '</span>';
      html += '</div>';
    });

    html += '<div class="quote-summary__totals">';
    html += '  <div class="quote-summary__totals-label">TOTAL ESTIMADO</div>';
    html += '  <div class="quote-summary__total-dop quote-summary__total-dop--main">RD$' + dop.toLocaleString('es-DO') + '</div>';
    html += '  <div class="quote-summary__total-dop">Pesos dominicanos (DOP)</div>';
    html += '</div>';

    this.els.summary.innerHTML = html;

    // ✅ Lógica dinámica para los botones
    const rep = isReparacion ? this.reparacion : null;
    const tipoDoc = rep ? rep.tipoDoc : this.documento.tipoDoc;
    const btnDownloadText = document.getElementById('quoteDownloadText');
    const btnRequestSigned = document.getElementById('quoteRequestSigned');

    const btnRequestSignedWA = document.getElementById('quoteRequestSignedWA');

    if (tipoDoc === 'factura') {
      if (btnDownloadText) btnDownloadText.textContent = 'DESCARGAR FACTURA';
      if (btnRequestSigned) btnRequestSigned.style.display = 'none';
      if (btnRequestSignedWA) btnRequestSignedWA.style.display = 'none';
    } else {
      if (btnDownloadText) btnDownloadText.textContent = 'DESCARGAR COTIZACIÓN';
      if (btnRequestSigned) btnRequestSigned.style.display = 'inline-flex';
      if (btnRequestSignedWA) btnRequestSignedWA.style.display = 'inline-flex';
    }

    this._actualizarBloqueDocumentos();
    this._actualizarBloqueTargetica(isReparacion);
  },

  async _confirmarGeneracion() {
    const isReparacion = this.service === 'reparacion';
    const rep = isReparacion ? this.reparacion : null;
    const tipoDoc = rep ? rep.tipoDoc : this.documento.tipoDoc;
    const estado = rep ? rep.estado : this.documento.estado;

    let tipoLabel = 'COTIZACIÓN';
    if (tipoDoc === 'factura') {
      tipoLabel = estado === 'pagada' ? 'FACTURA PAGADA' : 'FACTURA NO PAGADA';
    }

    const esFacturaPagada = (tipoDoc === 'factura' && estado === 'pagada');
    const disponibles = (esFacturaPagada && typeof window.JCDC_Plantillas !== 'undefined' && window.JCDC_Plantillas.disponibles)
      ? window.JCDC_Plantillas.disponibles(this.extras)
      : [];

    const calcConfirm = this.calculate();
    const totalConfirm = Math.round(calcConfirm.total || 0);
    const clienteConfirm = (rep ? (rep.cliente && rep.cliente.nombre) : (this.documento.cliente && this.documento.cliente.nombre)) || 'Cliente';

    let msg = '<div class="jcdc-confirm-meta">';
    msg += '  <div><span>Documento</span><strong>' + tipoLabel + '</strong></div>';
    msg += '  <div><span>Cliente</span><strong>' + clienteConfirm + '</strong></div>';
    msg += '  <div><span>Total estimado</span><strong class="jcdc-confirm-meta__total">RD$' + totalConfirm.toLocaleString('es-DO') + '</strong></div>';
    if (disponibles.length) {
      msg += '  <div><span>Adicionales</span><strong>' + disponibles.length + ' documento' + (disponibles.length === 1 ? '' : 's') + '</strong></div>';
    }
    msg += '</div>';
    msg += '<p class="jcdc-confirm-note"><i class="fa-solid fa-stamp"></i> Se guardará con su <strong>código de verificación</strong>. En el siguiente paso podrás solicitarla firmada y sellada.</p>';


    return this._confirmar(msg, {
      titulo: 'Confirmar generación',
      tipo: 'info',
      okLabel: 'Sí, generar',
      cancelLabel: 'Atrás',
      icono: 'fa-file-circle-check'
    });
  },

  async _generarTodo() {
    const isReparacion = this.service === 'reparacion';
    const rep = isReparacion ? this.reparacion : null;
    const tipoDoc = rep ? rep.tipoDoc : this.documento.tipoDoc;
    const estado  = rep ? rep.estado  : this.documento.estado;
    const esFacturaPagada = (tipoDoc === 'factura' && estado === 'pagada');

    try { this.registrarDocumento(); } catch (e) { console.error('[JCDC]', e); }

    if (tipoDoc === 'cotizacion') {
      console.log('[JCDC] Cotización: sin adicionales.');
      return;
    }
    if (!esFacturaPagada) {
      console.log('[JCDC] Factura no pagada: sin adicionales.');
      return;
    }

    const disponibles = (typeof window.JCDC_Plantillas !== 'undefined' && window.JCDC_Plantillas.disponibles)
      ? window.JCDC_Plantillas.disponibles(this.extras)
      : [];
    if (!disponibles.length) return;

    const tipos = disponibles.map(function (d) { return d.id; });
    const data = this._buildDocsData();
    if (!data) return;

    const docs = window.JCDC_Plantillas.compute(data, tipos);
    if (!docs || !docs.length) return;

    this._registrarDocumentosGenerados(docs, data);
    window.JCDC_Plantillas.open(data, docs);
  },

  _buildDocsData() {
    const isReparacion = this.service === 'reparacion';
    const calc = this.calculate();
    const total = calc.total;
    const lines = calc.lines;

    const isAccesorios = this.service === 'accesorios';
    const esDOP = isReparacion || isAccesorios;
    const rep = isReparacion ? this.reparacion : null;
    const doc = this.documento;
    const cfgServ = this.services[this.service] || {};
    const cli = rep ? rep.cliente : doc.cliente;
    const eqList = (window.SOPORTE_CONFIG.equipos || []);
    const equipo = rep ? (eqList.find(function (e) { return e.id === rep.equipo; }) || {}) : {};

    const numeroBase = rep ? rep.numero : (this.documento.numero || this._generarNumeroDocumento());

    const fechaBaseVC = rep ? rep.fechaEmision : (this.documento.fechaEmision || new Date().toISOString().slice(0, 10));
    const codigoVCpadre = this.generarCodigoVerificacion(numeroBase, fechaBaseVC, total.toString());

    return {
      numero: numeroBase,
      tipoDoc: rep ? rep.tipoDoc : doc.tipoDoc,
      estado: rep ? rep.estado : doc.estado,
      fechaEmision: fechaBaseVC,
      garantiaDias: rep ? (rep.garantia || 0) : this.garantiaSeleccionada,
      cliente: {
        nombre: cli.nombre || '',
        cedula: cli.cedula || '',
        telefono: cli.telefono || '',
        email: cli.email || '',
        direccion: cli.direccion || ''
      },
      equipo: equipo.label || (rep ? rep.equipo : '') || '',
      marca: rep ? rep.marca : '',
      modelo: rep ? rep.modelo : '',
      descripcion: rep ? rep.descripcion : doc.observaciones,
      servicioLabel: cfgServ.label || '',
      lines: lines,
      total: total,
      moneda: 'DOP',
      rate: this.RATE_DOP,
      codigoVCpadre: codigoVCpadre
    };
  },

  _actualizarBloqueDocumentos() {
    const actionsContainer = document.querySelector('.quote-cta__actions');
    if (!actionsContainer) return;
    const prev = actionsContainer.querySelector('.rep-documentos-wrap');
    if (prev) prev.remove();
  },

  abrirModalDocumentos(disponibles) {
    const self = this;

    return new Promise(function (resolve) {
      const overlay = document.createElement('div');
      overlay.className = 'jcdc-docs-overlay';

      let itemsHtml = '';
      disponibles.forEach(function (d) {
        itemsHtml +=
          '<label class="jcdc-docs-item checked" data-doc-type="' + d.id + '">' +
          '  <input type="checkbox" checked value="' + d.id + '">' +
          '  <span class="jcdc-docs-check"><i class="fa-solid fa-check"></i></span>' +
          '  <span class="jcdc-docs-item-icon"><i class="fa-solid ' + d.icon + '"></i></span>' +
          '  <span class="jcdc-docs-item-body">' +
          '    <span class="jcdc-docs-item-name">' + d.label + '</span>' +
          '    <span class="jcdc-docs-item-desc">' + (d.descripcion || 'Con su propio código VC') + '</span>' +
          '  </span>' +
          '</label>';
      });

      overlay.innerHTML =
        '<div class="jcdc-docs-modal" role="dialog" aria-modal="true">' +
        '  <div class="jcdc-docs-icon"><i class="fa-solid fa-file-circle-plus"></i></div>' +
        '  <h3 class="jcdc-docs-title">Documentos adicionales</h3>' +
        '  <p class="jcdc-docs-sub">Selecciona los documentos que quieres generar.<br>Cada uno llevará su propio código de verificación VC.</p>' +
        '  <div class="jcdc-docs-list">' + itemsHtml + '</div>' +
        '  <p class="jcdc-docs-note">Los documentos se abrirán en una nueva pestaña.<br>Se imprimirán uno por página.</p>' +
        '  <div class="jcdc-docs-actions">' +
        '    <button type="button" class="jcdc-docs-btn jcdc-docs-btn--ghost" data-action="cancel">Cancelar</button>' +
        '    <button type="button" class="jcdc-docs-btn jcdc-docs-btn--primary" data-action="generate">' +
        '      <i class="fa-solid fa-print"></i> Generar e imprimir' +
        '    </button>' +
        '  </div>' +
        '</div>';
      document.body.appendChild(overlay);
      document.body.classList.add('jcdc-modal-open');

      overlay.querySelectorAll('.jcdc-docs-item').forEach(function (item) {
        const input = item.querySelector('input');
        item.addEventListener('click', function (e) {
          e.preventDefault();
          input.checked = !input.checked;
          item.classList.toggle('checked', input.checked);
        });
      });

      function cerrar(v) {
        document.body.classList.remove('jcdc-modal-open');
        overlay.classList.add('closing');
        setTimeout(function () { overlay.remove(); }, 200);
        resolve(v);
      }

      overlay.querySelector('[data-action="cancel"]').addEventListener('click', function () { cerrar(null); });

      overlay.querySelector('[data-action="generate"]').addEventListener('click', function () {
        const seleccionados = [];
        overlay.querySelectorAll('.jcdc-docs-item.checked input:checked').forEach(function (inp) {
          seleccionados.push(inp.value);
        });
        if (!seleccionados.length) {
          if (typeof Toast !== 'undefined') Toast.show('Selecciona al menos un documento', 'info', 2200);
          return;
        }
        cerrar(seleccionados);
      });

      overlay.addEventListener('click', function (e) { if (e.target === overlay) cerrar(null); });
      document.addEventListener('keydown', function esc(e) {
        if (e.key === 'Escape') { document.removeEventListener('keydown', esc); cerrar(null); }
      });
    }).then(function (seleccionados) {
      if (!seleccionados) return;
      self.imprimirDocumentosSeleccionados(seleccionados);
    });
  },

  async imprimirDocumentosSeleccionados(tipos) {
    if (typeof window.JCDC_Plantillas === 'undefined') {
      if (typeof Toast !== 'undefined') Toast.show('Módulo plantillas.js no cargado', 'error', 2500);
      return;
    }

    const data = this._buildDocsData();
    if (!data) return;

    const docs = window.JCDC_Plantillas.compute(data, tipos);
    if (!docs.length) return;

    this.registrarDocumento();
    this._registrarDocumentosGenerados(docs, data);
    window.JCDC_Plantillas.open(data, docs);
  },

  _registrarDocumentosGenerados(generados, data) {
    if (data.tipoDoc !== 'factura' || data.estado !== 'pagada') {
      console.log('[JCDC] Guard: solo se anidan adicionales en FACTURA PAGADA. Ignorado.');
      return;
    }
    const db = window.db;
    if (!db) {
      if (typeof Toast !== 'undefined') Toast.show('Error: sin base de datos', 'error', 3000);
      return;
    }
    const fechaTxt = new Date().toLocaleDateString('es-DO', { day: '2-digit', month: 'long', year: 'numeric' });
    const labels = { certificado: 'Certificado de servicio', documentacion: 'Documentación técnica', capacitacion: 'Certificado de capacitación' };
    const vcPadre = data.codigoVCpadre || '';
    if (!vcPadre) return;

    const adicionales = generados.map(function (g) {
      return {
        tipo: g.tipo,
        numero: g.numero,
        label: labels[g.tipo] || g.tipo,
        codigoVCpadre: vcPadre,
        fecha: fechaTxt,
        timestamp: Date.now(),
        snapshot: {
          tipoDoc: g.tipo,
          numero: g.numero,
          numeroPadre: data.numero,
          fechaEmision: data.fechaEmision,
          garantia: data.garantiaDias,
          cliente: data.cliente,
          equipo: data.equipo,
          marca: data.marca,
          modelo: data.modelo,
          descripcion: data.descripcion,
          lines: data.lines,
          rate: data.rate
        }
      };
    });

    db.collection('documentos').doc(vcPadre).set({
      documentosAdicionales: adicionales
    }, { merge: true })
      .then(function () { console.log('[Firestore] Adicionales anidados en', vcPadre); })
      .catch(function (err) { console.error('[Firestore]', err); });

    if (typeof Toast !== 'undefined') Toast.show(adicionales.length + ' doc anidado(s)', 'success', 2500);
  },

  _actualizarBloqueTargetica(isReparacion) {
    const self = this;
    const actionsContainer = document.querySelector('.quote-cta__actions');
    if (!actionsContainer) return;

    const prev = actionsContainer.querySelector('.rep-targetica-wrap');
    if (prev) prev.remove();

    if (!isReparacion || !this.reparacion) return;
    const rep = this.reparacion;
    const esAdmin = (this._tipoAcceso === 'admin' || this.facturaUnlocked);
    const esFactura = rep.tipoDoc === 'factura';
    const esPagada = rep.estado === 'pagada';
    const tieneDatos = !!rep.cliente.nombre && !!rep.equipo;
    if (!(esAdmin && esFactura && esPagada && tieneDatos)) return;

    const cantidadActual = this.cantidadTargeticas || 12;

    const wrap = document.createElement('div');
    wrap.className = 'rep-targetica-wrap';
    wrap.innerHTML = `
      <div class="rep-targetica-count">
        <span class="rep-targetica-count__label">Cantidad de targeticas:</span>
        <div class="rep-targetica-count__opts">
          <button type="button" class="rep-targetica-count__btn${cantidadActual === 1 ? ' active' : ''}" data-count="1">1</button>
          <button type="button" class="rep-targetica-count__btn${cantidadActual === 2 ? ' active' : ''}" data-count="2">2</button>
          <button type="button" class="rep-targetica-count__btn${cantidadActual === 4 ? ' active' : ''}" data-count="4">4</button>
          <button type="button" class="rep-targetica-count__btn${cantidadActual === 8 ? ' active' : ''}" data-count="8">8</button>
          <button type="button" class="rep-targetica-count__btn${cantidadActual === 12 ? ' active' : ''}" data-count="12">12</button>
        </div>
      </div>
      <button type="button" class="rep-targetica-btn" id="repTargeticaBtn">
        <i class="fa-solid fa-tag"></i>
        <span id="repTargeticaBtnLabel">IMPRIMIR ${cantidadActual} TARGETICA${cantidadActual === 1 ? '' : 'S'}</span>
      </button>
    `;

    actionsContainer.insertBefore(wrap, actionsContainer.firstChild);

    wrap.querySelectorAll('.rep-targetica-count__btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const n = parseInt(btn.dataset.count, 10);
        self.cantidadTargeticas = n;
        wrap.querySelectorAll('.rep-targetica-count__btn').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        const lbl = document.getElementById('repTargeticaBtnLabel');
        if (lbl) lbl.textContent = 'IMPRIMIR ' + n + ' TARGETICA' + (n === 1 ? '' : 'S');
      });
    });

    const tBtn = document.getElementById('repTargeticaBtn');
    if (tBtn) {
      tBtn.addEventListener('click', function () { self.imprimirTargetica(); });
    }
  },

  restart() {
    this.currentStep = 1;
    this.service = null;
    this.values = {};
    this.extras = {};
    this.reparacion = null;
    this.garantiaSeleccionada = 0;
    this.garantiaElegida = false;
    this.diasValidez = (window.SOPORTE_CONFIG && window.SOPORTE_CONFIG.documentos && window.SOPORTE_CONFIG.documentos.cotizacionValidezDias) || 15;
    this.documento = {
      tipoDoc: 'cotizacion',
      estado: 'pagada',
      cliente: { nombre: '', cedula: '', telefono: '', email: '', direccion: '' },
      observaciones: '',
      numero: '',
      fechaEmision: '',
      codigoVC: '',
      timestamp: 0
    };
    this.accesorios = {};
    this.accesoriosVariantes = {};
    this.accesoriosCatActiva = 'all';

    document.querySelectorAll('[data-service]').forEach(function (o) {
      o.classList.remove('checked');
      const inp = o.querySelector('input');
      if (inp) inp.checked = false;
    });
    document.querySelectorAll('[data-extra]').forEach(function (o) {
      o.classList.remove('checked');
      o.style.display = '';
      const inp = o.querySelector('input');
      if (inp) inp.checked = false;
    });

    this.renderStepIndicator();
    this.updateNextBtn();
    this.scrollTop();
    if (typeof Toast !== 'undefined') Toast.show('Cotizador reiniciado', 'info', 1600);
  },

  buildPlainText() {
    const cfg = this.services[this.service];
    const calc = this.calculate();
    const lines = calc.lines;
    const total = calc.total;
    const isReparacion = this.service === 'reparacion';
    const dop = Math.round(total || 0);
    const date = new Date().toLocaleDateString('es-DO', { day: '2-digit', month: 'long', year: 'numeric' });

    const esFactura = isReparacion && this.reparacion && this.reparacion.tipoDoc === 'factura';
    const numDocTxt = isReparacion && this.reparacion ? this.reparacion.numero : this._generarNumeroDocumento();
    const fechaBaseVC = isReparacion && this.reparacion
      ? this.reparacion.fechaEmision
      : (this.documento.fechaEmision || new Date().toISOString().slice(0, 10));
    const codigoVC = this.generarCodigoVerificacion(numDocTxt, fechaBaseVC, total.toString());

    let txt = '';
    txt += '═══════════════════════════════════════\n';
    txt += '  ' + (esFactura ? 'FACTURA' : 'COTIZACIÓN') + '\n';
    txt += '  JCDurán — Redes · Ciberseguridad\n';
    txt += '═══════════════════════════════════════\n\n';
    txt += 'Fecha: ' + date + '\n';
    txt += 'Servicio: ' + cfg.label + '\n';

    if (isReparacion && this.reparacion) {
      const r = this.reparacion;
      txt += 'Documento: ' + r.numero + '\n';
      if (r.cliente.nombre) txt += 'Cliente: ' + r.cliente.nombre + '\n';
      if (r.equipo) txt += 'Equipo: ' + r.equipo + (r.marca ? ' ' + r.marca : '') + (r.modelo ? ' ' + r.modelo : '') + '\n';
      if (!esFactura) txt += 'Válida hasta: ' + r.fechaVencimiento + '\n';
      if (codigoVC) txt += 'Verificación: ' + codigoVC + '\n';
    } else {
      const doc = this.documento;
      txt += 'Documento: ' + numDocTxt + '\n';
      if (doc.cliente.nombre) txt += 'Cliente: ' + doc.cliente.nombre + '\n';
      if (codigoVC) txt += 'Verificación: ' + codigoVC + '\n';
    }
    txt += '\n── DETALLE ────────────────────────────\n';

    lines.forEach(function (l) {
      const sub = l.sub ? ' (' + l.sub + ')' : '';
      const valueDOP = Math.round(l.value || 0);
      txt += '• ' + l.label + sub + '\n';
      txt += '  RD$' + valueDOP.toLocaleString('es-DO') + '\n';
    });

    txt += '\n── TOTALES ────────────────────────────\n';
    txt += 'TOTAL:  RD$' + Math.round(dop).toLocaleString('es-DO') + '\n';
    if (isReparacion && esFactura) txt += '*** PAGADO ***\n';
    txt += '\nContacto:\n';
    txt += '  Email: jcdurancasado@gmail.com\n';
    txt += '  Web:   https://jcdurancasado.github.io/inf/\n';
    return txt;
  },

  sendWhatsApp() {
    if (!this.service) {
      if (typeof Toast !== 'undefined') Toast.show('Completa el cotizador primero', 'info', 2000);
      return;
    }
    this.registrarDocumento();
    const txt = this.buildPlainText();
    const wa = String((window.SOPORTE_CONFIG && window.SOPORTE_CONFIG.whatsapp) || 'ing.jcdurancasado').replace(/^@/, '');
    const url = 'https://wa.me/' + wa + '?text=' + encodeURIComponent(txt);
    window.open(url, '_blank', 'noopener');
    if (typeof Toast !== 'undefined') Toast.show('Abriendo WhatsApp…', 'success', 1800);
  },

  requestSigned() {
    if (!this.service) {
      if (typeof Toast !== 'undefined') Toast.show('Completa el cotizador primero', 'info', 2000);
      return;
    }
    
    this.registrarDocumento();

    const isReparacion = this.service === 'reparacion';
    const rep = isReparacion ? this.reparacion : null;
    const doc = this.documento;
    
    const cliente = rep ? (rep.cliente.nombre || 'Cliente') : (doc.cliente.nombre || 'Cliente');
    const num = rep ? (rep.numero || 'No generado') : (doc.numero || 'No generado');
    const vc = rep ? (rep.codigoVC || 'No generado') : (doc.codigoVC || 'No generado');
    const tipo = rep ? (rep.tipoDoc === 'factura' ? 'Factura' : 'Cotización') : (doc.tipoDoc === 'factura' ? 'Factura' : 'Cotización');

    const provEmail = (window.SOPORTE_CONFIG && window.SOPORTE_CONFIG.proveedor && window.SOPORTE_CONFIG.proveedor.email) || 'jcdurancasado@gmail.com';
    
    const subject = `Solicitud de ${tipo} Firmada - ${num}`;
    const body = `Hola Julio C. Durán Casado,\n\nAcabo de generar la ${tipo} ${num} (VC: ${vc}) a nombre de ${cliente}.\n\nNecesito que la misma sea firmada y sellada por el encargado.\n\n¡Gracias!`;
    
    window.location.href = `mailto:${provEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    
    if (typeof Toast !== 'undefined') Toast.show('Abriendo cliente de correo...', 'success', 1800);
  },

  requestSignedWA() {
    if (!this.service) {
      if (typeof Toast !== 'undefined') Toast.show('Completa el cotizador primero', 'info', 2000);
      return;
    }
    
    this.registrarDocumento();

    const isReparacion = this.service === 'reparacion';
    const rep = isReparacion ? this.reparacion : null;
    const doc = this.documento;
    
    const cliente = rep ? (rep.cliente.nombre || 'Cliente') : (doc.cliente.nombre || 'Cliente');
    const num = rep ? (rep.numero || 'No generado') : (doc.numero || 'No generado');
    const vc = rep ? (rep.codigoVC || 'No generado') : (doc.codigoVC || 'No generado');
    const tipo = rep ? (rep.tipoDoc === 'factura' ? 'Factura' : 'Cotización') : (doc.tipoDoc === 'factura' ? 'Factura' : 'Cotización');

    const msg = `Hola Julio C. Durán Casado, acabo de generar la ${tipo} *${num}* (VC: ${vc}) a nombre de *${cliente}*. Necesito que la misma sea firmada y sellada por el encargado. ¡Gracias!`;
    const wa = String((window.SOPORTE_CONFIG && window.SOPORTE_CONFIG.whatsapp) || 'ing.jcdurancasado').replace(/^@/, '');
    window.open(`https://wa.me/${wa}?text=${encodeURIComponent(msg)}`, '_blank');
    
    if (typeof Toast !== 'undefined') Toast.show('Abriendo WhatsApp…', 'success', 1800);
  },

  sendEmail() {
    if (!this.service) {
      if (typeof Toast !== 'undefined') Toast.show('Completa el cotizador primero', 'info', 2000);
      return;
    }
    this.registrarDocumento();
    const cfg = this.services[this.service];
    const subject = 'Solicitud de cotización — ' + cfg.label;
    const body = this.buildPlainText();
    const url = 'mailto:jcdurancasado@gmail.com?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
    window.location.href = url;
  },

  generarSello(fecha, numDoc, tipoDoc, estado) {
    const cfg = window.SOPORTE_CONFIG.documentos || {};
    const prov = (window.SOPORTE_CONFIG.proveedor) || {};
    const nombre = (prov.nombre || 'JCDURÁN CASADO').toUpperCase();

    let color, texto, fontBig, letterSpacing;

    if (tipoDoc === 'factura') {
      const esPagada = estado !== 'no-pagada';
      color = esPagada ? (cfg.colorSelloPagado || '#0a7f2e') : (cfg.colorSelloNoPagada || '#c81e1e');
      texto = esPagada ? 'PAGADO' : 'NO PAGADA';
      fontBig = esPagada ? 34 : 21;
      letterSpacing = esPagada ? 4 : 2.5;
    } else {
      color = cfg.colorSelloCotizacion || '#0369a1';
      texto = 'COTIZACIÓN';
      fontBig = 21;
      letterSpacing = 1;
    }

    return `
<svg viewBox="0 0 220 220" xmlns="http://www.w3.org/2000/svg" class="sello-svg">
  <defs>
    <path id="arcT-${numDoc}" d="M 23,110 A 87,87 0 0 1 197,110" fill="none"/>
    <path id="arcB-${numDoc}" d="M 15,110 A 95,95 0 0 0 205,110" fill="none"/>
    <filter id="rough-${numDoc}">
      <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="3" result="n"/>
      <feDisplacementMap in="SourceGraphic" in2="n" scale="0.5" xChannelSelector="R" yChannelSelector="G"/>
    </filter>
  </defs>
  <g filter="url(#rough-${numDoc})" fill="none" stroke="${color}">
    <circle cx="110" cy="110" r="104" stroke-width="3.5"/>
    <circle cx="110" cy="110" r="80" stroke-width="1.2"/>

    <text font-family="Arial Black, sans-serif" font-size="13" font-weight="900" fill="${color}" stroke="none" letter-spacing="2">
      <textPath href="#arcT-${numDoc}" startOffset="50%" text-anchor="middle">${nombre}</textPath>
    </text>

    <text font-family="Arial, sans-serif" font-size="8.5" fill="${color}" stroke="none" letter-spacing="1.2">
      <textPath href="#arcB-${numDoc}" startOffset="50%" text-anchor="middle">REDES · CIBERSEGURIDAD · SOPORTE TÉCNICO</textPath>
    </text>

    <line x1="30" y1="100" x2="190" y2="100" stroke-width="1.2"/>
    <text x="110" y="122" font-family="Arial Black, sans-serif" font-size="${fontBig}" font-weight="900" fill="${color}" stroke="none" text-anchor="middle" letter-spacing="${letterSpacing}">${texto}</text>
    <line x1="30" y1="136" x2="190" y2="136" stroke-width="1.2"/>

    <text x="110" y="151" font-family="Arial, sans-serif" font-size="7.5" fill="${color}" stroke="none" text-anchor="middle" letter-spacing="2">FECHA</text>
    <text x="110" y="162" font-family="Arial Black, sans-serif" font-size="9" fill="${color}" stroke="none" text-anchor="middle">${fecha}</text>
    <text x="110" y="175" font-family="Arial, sans-serif" font-size="7" fill="${color}" stroke="none" text-anchor="middle" letter-spacing="0.8">${numDoc}</text>
  </g>
</svg>`;
  },

  registrarDocumento() {
    if (!this.service) return '';

    const isReparacion = this.service === 'reparacion';
    const esDOP = true;
    const calc  = this.calculate();
    const lines = calc.lines;
    const total = Math.round(calc.total || 0);
    const dop   = total;
    const usd   = null;
    const date  = new Date().toLocaleDateString('es-DO', { day: '2-digit', month: 'long', year: 'numeric' });

    const rep       = isReparacion ? this.reparacion : null;
    const isFactura = rep ? (rep.tipoDoc === 'factura') : (this.documento.tipoDoc === 'factura');
    const estado    = rep ? (rep.estado || 'pagada') : (this.documento.estado || 'pagada');
    const esPagada  = estado === 'pagada';
    const numDoc    = rep ? rep.numero : this._generarNumeroDocumento();

    const fechaBaseVC = rep ? rep.fechaEmision : (this.documento.fechaEmision || new Date().toISOString().slice(0, 10));
    const codigoFinal = this.generarCodigoVerificacion(numDoc, fechaBaseVC, total.toString());

    if (!rep) {
      this.documento.codigoVC = codigoFinal;
      this.documento.fechaEmision = fechaBaseVC;
    } else {
      rep.codigoVC = codigoFinal;
    }

    try {
      const registro = JSON.parse(localStorage.getItem('jcdc_registro_docs') || '[]');
      const idx = registro.findIndex(function (r) { return r.numero === numDoc; });

      const historial = (idx >= 0 && registro[idx].historial) ? registro[idx].historial : [];

      if (idx < 0) {
        historial.push({
          evento: 'emision',
          titulo: isFactura ? 'Factura emitida' : 'Cotización emitida',
          descripcion: isFactura
            ? (esPagada ? 'Documento emitido con estado PAGADA' : 'Documento emitido con estado NO PAGADA')
            : 'Documento generado desde el cotizador',
          fecha: date,
          timestamp: Date.now()
        });
      }

      const cfgServicio = this.services[this.service] || {};

      const nuevoDoc = {
        tipo: isFactura ? 'factura' : 'cotizacion',
        estado: isFactura ? estado : '—',
        numero: numDoc,
        fecha: date,
        fechaISO: new Date().toISOString(),
        total: total,
        moneda: esDOP ? 'DOP' : 'USD',
        cliente: rep ? (rep.cliente.nombre || '—') : (this.documento.cliente.nombre || '—'),
        equipo: rep ? (rep.equipo || '—') : (cfgServicio.label || '—'),
        codigoVC: codigoFinal,
        timestamp: Date.now(),
        historial: historial,
        comentarios: (idx >= 0 && registro[idx].comentarios) ? registro[idx].comentarios : [],
        snapshot: {
          tipoDoc: rep ? rep.tipoDoc : 'cotizacion',
          numero: numDoc,
          fechaEmision: rep ? rep.fechaEmision : new Date().toISOString().slice(0, 10),
          fechaVencimiento: rep ? rep.fechaVencimiento : (function () {
            var dVenc = new Date(fechaBaseVC + 'T12:00:00');
            dVenc.setDate(dVenc.getDate() + (parseInt(this.diasValidez, 10) || 15));
            return dVenc.toISOString().slice(0, 10);
          }).call(this),
          diasValidez: rep ? rep.diasValidez : this.diasValidez,
          garantia: rep ? (rep.garantia || this.garantiaSeleccionada) : this.garantiaSeleccionada,
          cliente: rep ? JSON.parse(JSON.stringify(rep.cliente || {})) : JSON.parse(JSON.stringify(this.documento.cliente || {})),
          equipo: rep ? (rep.equipo && rep.equipo !== 'all' ? rep.equipo : ((this.services[this.service] || {}).label || 'Reparación Técnica')) : ((this.services[this.service] || {}).label || ''),
          marca: rep ? rep.marca : '',
          modelo: rep ? rep.modelo : '',
          descripcion: rep ? rep.descripcion : '',
          problemas: rep ? (rep.problemas || []) : [],
          lines: lines,
          totalUSD: usd,
          totalDOP: dop,
          rate: this.RATE_DOP,
          extras: JSON.parse(JSON.stringify(this.extras || {})),
          servicioId: this.service,
          servicioLabel: (this.services[this.service] || {}).label || ''
        }
      };

      if (idx >= 0) registro[idx] = nuevoDoc;
      else registro.push(nuevoDoc);

      localStorage.setItem('jcdc_registro_docs', JSON.stringify(registro));
      console.log('[JCDC] Registro guardado:', numDoc, codigoFinal);

      try {
        var db = window.db;
        if (db && codigoFinal) {
          var docParaNube = {
            tipo: nuevoDoc.tipo,
            estado: nuevoDoc.estado,
            numero: nuevoDoc.numero,
            fecha: nuevoDoc.fecha,
            fechaISO: nuevoDoc.fechaISO,
            total: nuevoDoc.total,
            moneda: nuevoDoc.moneda,
            cliente: nuevoDoc.cliente,
            equipo: nuevoDoc.equipo,
            codigoVC: nuevoDoc.codigoVC,
            timestamp: nuevoDoc.timestamp,
            historial: nuevoDoc.historial,
            comentarios: nuevoDoc.comentarios,
            snapshot: nuevoDoc.snapshot
          };

          db.collection('documentos').doc(codigoFinal).set(docParaNube, { merge: true })
            .then(function () { console.log('[Firestore] ✓', codigoFinal); })
            .catch(function (err) { console.error('[Firestore] ✗', err); });
        }
      } catch (e) {
        console.error('[Firestore] Error:', e);
      }

      try {
        this._emailsEnviados = this._emailsEnviados || {};
        if (codigoFinal && !this._emailsEnviados[codigoFinal]) {
          this._emailsEnviados[codigoFinal] = true;

          var apiBase = (window.SOPORTE_CONFIG && window.SOPORTE_CONFIG.apiBaseUrl) || 'https://jcdcapi.vercel.app';

          var payload = {
            tipo: isFactura ? 'factura' : 'cotizacion',
            numero: numDoc,
            codigoVC: codigoFinal,
            cliente: rep ? (rep.cliente.nombre || 'Sin nombre') : 'Sin nombre',
            total: total,
            moneda: esDOP ? 'DOP' : 'USD',
            fecha: date
          };

          fetch(apiBase + '/api/enviar-cotizacion', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          })
          .then(function (r) { return r.json(); })
          .then(function (d) {
            if (d && d.ok) console.log('[JCDC] ✓ Email enviado:', numDoc);
          })
          .catch(function (err) { console.warn('[JCDC] Email fail:', err); });
        }
      } catch (e) {
        console.warn('[JCDC] Error email:', e);
      }

      return codigoFinal;
    } catch (e) {
      console.error('[JCDC] Error guardando:', e);
      return codigoFinal;
    }
  },

  downloadPDF() {
    if (!this.service) {
      if (typeof Toast !== 'undefined') Toast.show('Completa el cotizador primero', 'info', 2000);
      return;
    }

    const isReparacion = this.service === 'reparacion';
    const calc = this.calculate();
    const lines = calc.lines;
    const total = Math.round(calc.total || 0);
    const dop = total;
    const date = new Date().toLocaleDateString('es-DO', { day: '2-digit', month: 'long', year: 'numeric' });

    const prov = (window.SOPORTE_CONFIG && window.SOPORTE_CONFIG.proveedor) || {};
    const docCfg = (window.SOPORTE_CONFIG && window.SOPORTE_CONFIG.documentos) || {};
    const rep = isReparacion ? this.reparacion : null;
    const isFactura = rep && rep.tipoDoc === 'factura';
    const estado = (rep && rep.estado) ? rep.estado : 'pagada';
    const esPagada = estado === 'pagada';
    const numDoc = rep ? rep.numero : this._generarNumeroDocumento();
    const tituloDoc = isFactura ? 'FACTURA' : 'COTIZACIÓN';
    const rate = this.RATE_DOP;

    let colorDoc;
    if (isFactura) {
      colorDoc = esPagada ? (docCfg.colorSelloPagado || '#0a7f2e') : (docCfg.colorSelloNoPagada || '#c81e1e');
    } else {
      colorDoc = docCfg.colorSelloCotizacion || '#0369a1';
    }

    const fechaBaseVC = rep ? rep.fechaEmision : (this.documento.fechaEmision || new Date().toISOString().slice(0, 10));
    const codigoVC = this.generarCodigoVerificacion(numDoc, fechaBaseVC, total.toString());

    try {
      if (window.goatcounter && window.goatcounter.count) {
        window.goatcounter.count({
          path: isFactura ? 'factura-generada' : 'cotizacion-generada',
          title: isFactura ? 'Factura generada' : 'Cotización generada',
          event: true
        });
      }
    } catch (e) {}

    this.registrarDocumento();

    let clienteBlock = '';
    const cliData = rep ? rep.cliente : this.documento.cliente;
    if (cliData && (cliData.nombre || cliData.cedula || cliData.telefono || cliData.email || cliData.direccion)) {
      clienteBlock += '<div class="info-block">';
      clienteBlock += '  <div class="info-block__title">DATOS DEL CLIENTE</div>';
      clienteBlock += '  <div class="info-block__grid">';
      clienteBlock += '    <div class="ii"><span>Cliente</span><strong>' + (cliData.nombre || '—') + '</strong></div>';
      clienteBlock += '    <div class="ii"><span>Cédula / RNC</span><strong>' + (cliData.cedula || '—') + '</strong></div>';
      clienteBlock += '    <div class="ii"><span>Teléfono</span><strong>' + (cliData.telefono || '—') + '</strong></div>';
      clienteBlock += '    <div class="ii"><span>Email</span><strong>' + (cliData.email || '—') + '</strong></div>';
      if (cliData.direccion) clienteBlock += '    <div class="ii ii--full"><span>Dirección</span><strong>' + cliData.direccion + '</strong></div>';
      clienteBlock += '  </div>';
      clienteBlock += '</div>';
    }

    let equipoBlock = '';
    if (rep) {
      const eqList = (window.SOPORTE_CONFIG && window.SOPORTE_CONFIG.equipos) || [];
      const eq = eqList.find(function (e) { return e.id === rep.equipo; });
      const servCfg = this.services[this.service] || {};
      const servNombre = servCfg.label || 'Reparación Técnica';
      const eqLabel = (eq && eq.label)
        ? (servNombre + ' · ' + eq.label)
        : servNombre;
      equipoBlock += '<div class="info-block">';
      equipoBlock += '  <div class="info-block__title">EQUIPO / SERVICIO</div>';
      equipoBlock += '  <div class="info-block__grid">';
      equipoBlock += '    <div class="ii ii--full"><span>Equipo</span><strong>' + eqLabel + (rep.marca ? ' · ' + rep.marca : '') + (rep.modelo ? ' ' + rep.modelo : '') + '</strong></div>';
      equipoBlock += '  </div>';
      equipoBlock += '</div>';
    } else if (!isReparacion) {
      const cfgServ = this.services[this.service] || {};
      if (cfgServ.label) {
        equipoBlock += '<div class="info-block">';
        equipoBlock += '  <div class="info-block__title">EQUIPO / SERVICIO</div>';
        equipoBlock += '  <div class="info-block__grid">';
        equipoBlock += '    <div class="ii ii--full"><span>Servicio</span><strong>' + cfgServ.label + '</strong></div>';
        equipoBlock += '  </div>';
        equipoBlock += '</div>';
      }
    }

    let rows = '';
    lines.forEach(function (l) {
      const sub = l.sub ? '<div class="row-sub">' + l.sub + '</div>' : '';
      const lValueDOP = Math.round(l.value || 0);
      const price = 'RD$' + lValueDOP.toLocaleString('es-DO');
      rows += '<tr>';
      rows += '  <td>' + l.label + sub + '</td>';
      rows += '  <td class="row-price">' + price + '</td>';
      rows += '</tr>';
    });

    const totalRow = 'RD$' + dop.toLocaleString('es-DO');

    const hora = new Date().toLocaleTimeString('es-DO', { hour: '2-digit', minute: '2-digit' });
    const garantiaDias = (rep && typeof rep.garantia === 'number') ? rep.garantia : this.garantiaSeleccionada;
    const garantiaTexto = garantiaDias === 0
      ? 'Este servicio <strong>no incluye garantía</strong>.'
      : 'Garantía de <strong>' + garantiaDias + ' días</strong> sobre el servicio.';
    const notaTexto = isFactura
      ? '<strong>Nota:</strong> Esta factura corresponde al servicio descrito arriba. ' + garantiaTexto + ' Gracias por su preferencia.'
      : '<strong>Nota:</strong> Cotización generada desde el cotizador web <strong>jcdurancasado.github.io/inf</strong> el ' + date + ' a las ' + hora + '. Válida por ' + (rep ? rep.diasValidez : this.diasValidez) + ' días.';

    const obsReal = rep ? rep.descripcion : this.documento.observaciones;
    const observacionesTexto = (obsReal && obsReal.trim())
      ? obsReal
      : '<span class="obs-empty">Sin observaciones registradas</span>';

    const watermarkHTML = (!isFactura && docCfg.mostrarWatermark !== false)
      ? '<div class="watermark-doc">COTIZACIÓN</div>'
      : '';

    const selloHTML = '<div class="sello-container">' +
      this.generarSello(date, numDoc, isFactura ? 'factura' : 'cotizacion', estado) +
      '</div>';
    const firmaHTML = (window.JCDC_FIRMA && window.JCDC_FIRMA.length > 50)
      ? '<img src="' + window.JCDC_FIRMA + '" alt="Firma" class="firma-img">'
      : '';

    const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <title>${tituloDoc} ${numDoc}</title>
  <style>
    @page { size: Letter; margin: 12mm 10mm; }
    * { box-sizing: border-box; margin: 0; padding: 0;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
        color-adjust: exact !important; }
    html, body { height: auto; }
    body {
      font-family: 'Segoe UI', Roboto, Arial, sans-serif;
      color: #111;
      padding: 8px 10px;
      max-width: 720px;
      margin: 0 auto;
      font-size: 11px;
      line-height: 1.4;
      position: relative;
    }
    .header { border-bottom: 3px solid ${colorDoc}; padding-bottom: 10px; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; }
    .brand { font-size: 17px; font-weight: 800; color: #0a0a0f; letter-spacing: 0.5px; }
    .brand small { display: block; font-size: 9px; font-weight: 400; color: #666; letter-spacing: 2px; margin-top: 3px; }
    .meta { text-align: right; font-size: 11px; color: #666; }
    .meta strong { color: #111; font-size: 14px; display: block; letter-spacing: 0.5px; }
    .doc-type { text-align: center; font-size: 24px; font-weight: 900; letter-spacing: 5px; color: ${colorDoc}; margin-bottom: 4px; text-transform: uppercase; }
    .doc-sub { text-align: center; font-size: 11px; color: #666; margin-bottom: 14px; }
    .info-block { margin-bottom: 10px; }
    .info-block__title { font-size: 9.5px; font-weight: 700; letter-spacing: 2px; color: #0369a1; margin-bottom: 5px; padding-bottom: 2px; border-bottom: 1px solid #e0e6ed; }
    .info-block__grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
    .ii { padding: 6px 8px; background: #f5f7fa; border-radius: 3px; border-left: 2.5px solid ${colorDoc}; }
    .ii--full { grid-column: 1 / -1; }
    .ii span { display: block; font-size: 8px; letter-spacing: 1px; color: #94a3b8; text-transform: uppercase; margin-bottom: 2px; font-weight: 600; }
    .ii strong { font-size: 11.5px; color: #111; word-break: break-word; font-weight: 600; }
    .section-title { font-size: 11px; letter-spacing: 3px; text-transform: uppercase; color: #ffffff; background: #000000; padding: 8px 12px; margin: 14px 0 0; font-weight: 700; border-radius: 3px 3px 0 0; page-break-after: avoid; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 11px; page-break-inside: auto; }
    thead { display: table-header-group; }
    thead th { background: #2f2f42; color: #fff; padding: 6px 10px; text-align: left; font-size: 9px; letter-spacing: 1.5px; text-transform: uppercase; font-weight: 700; }
    thead th:last-child { text-align: right; }
    tbody td { padding: 7px 10px; border-bottom: 1px solid #e5e7eb; font-size: 11px; }
    tbody tr { page-break-inside: avoid; }
    tbody tr:last-child td { border-bottom: none; }
    .row-sub { font-size: 9.5px; color: #64748b; margin-top: 2px; font-weight: 500; }
    .row-price { text-align: right; font-weight: 700; white-space: nowrap; }
    .totals { background: #f0f9ff; padding: 14px 12px; border-radius: 6px; margin-bottom: 12px; text-align: center; border: 1.5px solid ${colorDoc}; page-break-inside: avoid; }
    .totals .label { font-size: 9px; letter-spacing: 2.5px; color: #666; margin-bottom: 4px; font-weight: 700; }
    .totals .amount { font-size: 24px; font-weight: 900; color: #0a0a0f; letter-spacing: -0.5px; }
    .totals .sub { font-size: 10px; color: #444; margin-top: 3px; }
    .note { padding: 8px 11px; background: #fff9e6; border-left: 3px solid #fbbf24; border-radius: 0 3px 3px 0; font-size: 10px; color: #555; line-height: 1.5; margin-bottom: 10px; page-break-inside: avoid; }
    .obs { padding: 8px 11px; background: #f0f9ff; border-left: 3px solid ${colorDoc}; border-radius: 0 3px 3px 0; font-size: 10px; color: #555; line-height: 1.5; margin-bottom: 10px; min-height: 40px; page-break-inside: avoid; }
    .obs .obs-empty { color: #94a3b8; font-style: italic; }
    .obs strong { color: #111; }
    .verif { text-align: center; padding: 7px 12px; background: #f0f9ff; border: 1px dashed ${colorDoc}; border-radius: 4px; font-family: 'Courier New', monospace; font-size: 10px; color: ${colorDoc}; letter-spacing: 0.5px; margin-bottom: 14px; page-break-inside: avoid; }
    .verif strong { color: #0c4a6e; font-weight: 700; }
    .firma-wrapper { position: relative; margin-top: 26px; padding-top: 6px; page-break-inside: avoid; break-inside: avoid; }
    .firma-block { display: grid; grid-template-columns: 1fr 1fr; gap: 60px; }
    .firma-item { text-align: center; }
    .firma-line { border-bottom: 1.3px solid #111; height: 42px; width: 70%; margin: 0 auto 8px; position: relative; }
    .firma-img { position: absolute; bottom: -18px; left: 50%; transform: translateX(-50%); max-width: 270px; max-height: 75px; object-fit: contain; pointer-events: none; mix-blend-mode: multiply; }
    .firma-label { font-size: 9px; color: #666; letter-spacing: 1.2px; text-transform: uppercase; font-weight: 700; }
    .firma-name { font-size: 12px; font-weight: 700; color: #111; margin-top: 2px; }
    .firma-info { font-size: 10px; color: #777; margin-top: 2px; }
    .sello-container { position: absolute; top: 55%; left: 50%; transform: translate(-50%, -50%) rotate(-14deg); width: 175px; height: 175px; pointer-events: none; z-index: 5; opacity: 0.78; }
    .sello-svg { width: 100%; height: 100%; display: block; }
    .qr-block { text-align: left; margin: 14px 0 6px; position: relative; z-index: 3; page-break-inside: avoid; }
    .qr-inner { display: inline-block; text-align: center; }
    .qr-container { display: inline-block; width: 58px; height: 58px; background: #fff; padding: 3px; border-radius: 3px; border: 1px solid #ddd; line-height: 0; }
    .qr-container canvas, .qr-container img { width: 100% !important; height: 100% !important; display: block; }
    .qr-label { font-size: 8px; color: #666; letter-spacing: 1px; margin-top: 3px; font-weight: 600; }
    .footer { margin-top: 12px; padding-top: 8px; border-top: 1px solid #e5e7eb; font-size: 9px; color: #888; text-align: center; line-height: 1.5; page-break-inside: avoid; }
    .footer strong { color: #111; }
    .watermark-doc { position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%) rotate(-28deg); font-family: 'Arial Black', sans-serif; font-size: 110px; font-weight: 900; color: rgba(0, 188, 212, 0.05); letter-spacing: 14px; white-space: nowrap; pointer-events: none; z-index: 0; user-select: none; }
    @media print {
      body { padding: 0; }
      .info-block { break-inside: avoid; }
      .totals, .note, .obs, .verif, .firma-wrapper, .sello-container, .qr-block { break-inside: avoid; page-break-inside: avoid; }
    }
  </style>
</head>
<body>
  ${watermarkHTML}

  <div class="header">
    <div class="brand">
      <svg viewBox="0 0 100 100" width="42" height="42" style="flex-shrink:0;vertical-align:middle;margin-right:10px;">
        <path d="M50 4 L88 26 L88 62 Q88 88 50 96 Q12 88 12 62 L12 26 Z" fill="none" stroke="${colorDoc}" stroke-width="3.5" stroke-linejoin="round"/>
        <circle cx="50" cy="50" r="34" fill="none" stroke="${colorDoc}" stroke-width="1.5" opacity="0.55" stroke-dasharray="3 4"/>
        <circle cx="50" cy="50" r="24" fill="none" stroke="${colorDoc}" stroke-width="1.5" opacity="0.65" stroke-dasharray="2 3"/>
        <path d="M50 36 L60 42 L60 54 L50 60 L40 54 L40 42 Z" fill="${colorDoc}20" stroke="${colorDoc}" stroke-width="2.5" stroke-linejoin="round"/>
        <circle cx="50" cy="50" r="4" fill="${colorDoc}"/>
        <line x1="50" y1="4"  x2="50" y2="10" stroke="${colorDoc}" stroke-width="2.5" stroke-linecap="round"/>
        <line x1="88" y1="26" x2="83" y2="30" stroke="${colorDoc}" stroke-width="2.5" stroke-linecap="round"/>
        <line x1="88" y1="62" x2="83" y2="58" stroke="${colorDoc}" stroke-width="2.5" stroke-linecap="round"/>
        <line x1="50" y1="96" x2="50" y2="90" stroke="${colorDoc}" stroke-width="2.5" stroke-linecap="round"/>
        <line x1="12" y1="62" x2="17" y2="58" stroke="${colorDoc}" stroke-width="2.5" stroke-linecap="round"/>
        <line x1="12" y1="26" x2="17" y2="30" stroke="${colorDoc}" stroke-width="2.5" stroke-linecap="round"/>
      </svg>
      <span style="display:inline-block;vertical-align:middle;">
        ${prov.nombre || 'JCDURANCASADO'}
        <small style="display:block;font-size:8.5px;font-weight:400;color:#666;letter-spacing:1.4px;margin-top:2px;">REDES · CIBERSEGURIDAD · SOPORTE TÉCNICO</small>
      </span>
    </div>
    <div class="meta">
      <strong>${numDoc}</strong>
      <div>${date}</div>
    </div>
  </div>

  <div class="doc-type">${tituloDoc}</div>
  <div class="doc-sub">${isFactura ? (esPagada ? 'Comprobante de servicio · PAGADA' : 'Comprobante de servicio · PENDIENTE DE PAGO') : 'Propuesta de servicio'}</div>

  <div class="info-block">
    <div class="info-block__title">DATOS DEL PROVEEDOR</div>
    <div class="info-block__grid">
      <div class="ii"><span>Proveedor</span><strong>${prov.nombre || '—'}</strong></div>
      <div class="ii"><span>Cédula / RNC</span><strong>${prov.cedula || '—'}</strong></div>
      <div class="ii"><span>Teléfono</span><strong>${prov.telefono || '—'}</strong></div>
      <div class="ii"><span>Email</span><strong>${prov.email || '—'}</strong></div>
    </div>
  </div>

  ${clienteBlock}
  ${equipoBlock}

  ${(() => {
    const fechaEmision = rep ? rep.fechaEmision : this.documento.fechaEmision;
    if (!fechaEmision) return '';
    const diasVal = rep ? rep.diasValidez : this.diasValidez;
    const venc = rep ? rep.fechaVencimiento : (() => {
      const d = new Date(fechaEmision);
      d.setDate(d.getDate() + diasVal);
      return d.toISOString().slice(0, 10);
    })();
    return `
    <div class="info-block">
      <div class="info-block__title">INFORMACIÓN DEL DOCUMENTO</div>
      <div class="info-block__grid">
        <div class="ii"><span>Fecha de emisión</span><strong>${fechaEmision}</strong></div>
        <div class="ii"><span>${isFactura ? 'Estado' : 'Válida hasta'}</span><strong style="color:${isFactura ? colorDoc : '#111'};">${isFactura ? (esPagada ? '✓ PAGADA' : '✗ NO PAGADA') : venc + ' (' + diasVal + ' días)'}</strong></div>
      </div>
    </div>`;
  })()}

  <div class="section-title">Detalle del servicio</div>
  <table>
    <thead>
      <tr>
        <th>Descripción</th>
        <th>Monto (DOP)</th>
      </tr>
    </thead>
    <tbody>${rows || '<tr><td colspan="2" style="text-align:center;color:#888;padding:14px;">Sin elementos seleccionados</td></tr>'}</tbody>
  </table>

  <div class="totals">
    <div class="label">${isFactura ? (esPagada ? 'TOTAL PAGADO' : 'TOTAL A PAGAR') : 'TOTAL ESTIMADO'}</div>
    <div class="amount">${totalRow}</div>
    <div class="sub">Pesos dominicanos (DOP)</div>
  </div>

  <div class="obs"><strong>Observaciones:</strong> ${observacionesTexto}</div>

  <div class="note">${notaTexto}</div>

  ${codigoVC ? '<div class="verif">🔒 VERIFICACIÓN: <strong>' + codigoVC + '</strong> · ' + date + ' · Ref: ' + numDoc + '</div>' : ''}

  <div class="firma-wrapper">
    ${selloHTML}
    <div class="firma-block">
      <div class="firma-item">
        <div class="firma-line firma-line--con-firma">${firmaHTML}</div>
        <div class="firma-label">Entregado por</div>
        <div class="firma-name">${prov.nombre || '—'}</div>
        <div class="firma-info">${prov.profesion || ''}</div>
        <div class="firma-info">Cédula: ${prov.cedula || '—'}</div>
      </div>
      <div class="firma-item">
        <div class="firma-line"></div>
        <div class="firma-label">${isFactura ? 'Recibido por' : 'Aprobado por'}</div>
        <div class="firma-name">${rep && rep.cliente && rep.cliente.nombre ? rep.cliente.nombre : 'Cliente'}</div>
        <div class="firma-info">${rep && rep.cliente && rep.cliente.cedula ? 'Cédula: ' + rep.cliente.cedula : ''}</div>
        <div class="firma-info">Fecha: _______________</div>
      </div>
    </div>
  </div>

  <div class="qr-block">
    <div class="qr-inner">
      <div class="qr-container" id="qrContainer"></div>
      <div class="qr-label">VERIFICA EN: jcdurancasado.github.io/inf/verificar.html</div>
    </div>
  </div>

  <div class="footer">
    <strong>${prov.nombre || 'JCDURANCASADO'}</strong> · Redes · Ciberseguridad · Soporte Técnico<br>
    ${prov.email || ''} · ${prov.telefono || ''} · ${prov.web || ''}
  </div>

  <script src="https://cdn.jsdelivr.net/npm/qrcodejs/qrcode.min.js"><\/script>
  <script>
    function generarQR() {
      var cont = document.getElementById('qrContainer');
      if (!cont) return;
      try {
        if (typeof QRCode !== 'undefined') {
          cont.innerHTML = '';
          new QRCode(cont, {
            text: 'https://jcdurancasado.github.io/inf/verificar.html',
            width: 52,
            height: 52,
            colorDark: '#0a0a0f',
            colorLight: '#ffffff',
            correctLevel: QRCode.CorrectLevel.M
          });
          return true;
        }
      } catch (e) { console.error('QR error:', e); }
      return false;
    }

    window.addEventListener('load', function () {
      generarQR();
      setTimeout(function () {
        var cont = document.getElementById('qrContainer');
        if (cont && !cont.querySelector('canvas, img')) generarQR();
      }, 300);
      setTimeout(function () { window.print(); }, 900);
    });
  <\/script>
</body>
</html>`;

    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const win = window.open(url, '_blank');

    if (!win) {
      if (typeof Toast !== 'undefined') Toast.show('Permite las ventanas emergentes', 'error', 2500);
      URL.revokeObjectURL(url);
      return;
    }

    setTimeout(function () { URL.revokeObjectURL(url); }, 90000);

    const msg = isFactura
      ? ('Factura ' + (esPagada ? 'PAGADA' : 'NO PAGADA') + ' lista · QR + sello')
      : 'Cotización lista · QR';
    if (typeof Toast !== 'undefined') Toast.show(msg, 'success', 2200);
  },
};

document.addEventListener('DOMContentLoaded', function () {
  QuoteWizard.init();
});