import test from 'node:test';
import assert from 'node:assert/strict';
import {
  POS_DRAFT_STORAGE_KEY,
  parseVentasSubroute,
  resolveVentasRouteGuard,
  resolveCrmPosTargetRoute,
  validateQuoteForCRM,
  buildQuoteSignature,
  getActivePosPaymentMethods,
  getAvailablePosAccounts,
  validateSale,
  generateVentaAlCredito,
  addDaysIso,
} from '../src/utils/saleRules.js';
import { todayLima } from '../src/utils/businessData.js';
import {
  DEFAULT_METODOS_PAGO,
  normalizeMetodosPagoList,
  resolveAccountForPaymentMethod,
} from '../src/utils/treasuryLedger.js';

const sampleCart = [
  {
    cartKey: 'Producto-101',
    item: { id: 101, nombre: 'Polo Algodón Pima', precio: 50, _type: 'Producto' },
    qty: 2,
  },
  {
    cartKey: 'Servicio-201',
    item: { id: 201, nombre: 'Bordado Corporativo', precio: 18, _type: 'Servicio' },
    qty: 1,
  },
];

const validClientDni = {
  nombre: 'Rodrigo',
  apellidos: 'García',
  docType: 'DNI',
  documento: '45892314',
  telefono: '987654321',
  correo: 'rodrigo@ersoft.pe',
};

const validClientRuc = {
  nombre: 'Constructora Andina SAC',
  apellidos: '',
  docType: 'RUC',
  documento: '20600000002',
  telefono: '999888777',
  correo: 'compras@andina.pe',
};

const validSaleDataContado = {
  saleType: 'Ticket',
  client: validClientDni,
  total: 118,
  subtotal: 118,
  opGravada: 100,
  igvMonto: 18,
  igvRate: 18,
  condicion_pago: 'CONTADO',
  sucursalId: '1',
};

test('clave oficial de borrador POS coincide con ersoft_pos_draft_v1', () => {
  assert.equal(POS_DRAFT_STORAGE_KEY, 'ersoft_pos_draft_v1');
});

test('parseVentasSubroute y resolveVentasRouteGuard redirigen /ventas y rutas desconocidas a /ventas/productos', () => {
  assert.deepEqual(parseVentasSubroute('/ventas'), {
    subroute: 'index',
    step: 1,
    redirectTo: '/ventas/productos',
  });
  assert.deepEqual(parseVentasSubroute('/ventas/'), {
    subroute: 'index',
    step: 1,
    redirectTo: '/ventas/productos',
  });
  assert.deepEqual(parseVentasSubroute('/ventas/desconocida'), {
    subroute: 'unknown',
    step: 1,
    redirectTo: '/ventas/productos',
  });
  assert.deepEqual(parseVentasSubroute('/ventas/pagar/extra'), {
    subroute: 'unknown',
    step: 1,
    redirectTo: '/ventas/productos',
  });

  const guardIndex = resolveVentasRouteGuard({ pathname: '/ventas', cart: sampleCart });
  assert.equal(guardIndex.allowed, false);
  assert.equal(guardIndex.redirectTo, '/ventas/productos');

  const guardUnknown = resolveVentasRouteGuard({ pathname: '/ventas/otra-ruta', cart: sampleCart });
  assert.equal(guardUnknown.allowed, false);
  assert.equal(guardUnknown.redirectTo, '/ventas/productos');
});

test('guardias de /ventas/cliente y /ventas/cotizar exigen carrito o precarga entrante de CRM', () => {
  const prodEmpty = resolveVentasRouteGuard({ pathname: '/ventas/productos', cart: [] });
  assert.equal(prodEmpty.allowed, true);
  assert.equal(prodEmpty.step, 1);

  const clienteSinCarrito = resolveVentasRouteGuard({ pathname: '/ventas/cliente', cart: [] });
  assert.equal(clienteSinCarrito.allowed, false);
  assert.equal(clienteSinCarrito.redirectTo, '/ventas/productos');

  const cotizarSinCarrito = resolveVentasRouteGuard({ pathname: '/ventas/cotizar', cart: [] });
  assert.equal(cotizarSinCarrito.allowed, false);
  assert.equal(cotizarSinCarrito.redirectTo, '/ventas/productos');

  // Si llega incomingPreload con ítems en el mismo ciclo de navegación, no bloquea /ventas/cliente
  const clienteConPreload = resolveVentasRouteGuard({
    pathname: '/ventas/cliente',
    cart: [],
    incomingPreload: { cart: sampleCart },
  });
  assert.equal(clienteConPreload.allowed, true);
  assert.equal(clienteConPreload.step, 2);
  assert.equal(clienteConPreload.forceQuote, false);

  const cotizarConCarrito = resolveVentasRouteGuard({
    pathname: '/ventas/cotizar',
    cart: sampleCart,
  });
  assert.equal(cotizarConCarrito.allowed, true);
  assert.equal(cotizarConCarrito.step, 2);
  assert.equal(cotizarConCarrito.forceQuote, true);
});

test('guardias de /ventas/pagar verifican carrito, saleData válido y bloquean modo Cotizar', () => {
  const pagarSinCarrito = resolveVentasRouteGuard({
    pathname: '/ventas/pagar',
    cart: [],
    saleData: validSaleDataContado,
  });
  assert.equal(pagarSinCarrito.allowed, false);
  assert.equal(pagarSinCarrito.redirectTo, '/ventas/productos');

  const pagarSinSaleData = resolveVentasRouteGuard({
    pathname: '/ventas/pagar',
    cart: sampleCart,
    saleData: null,
  });
  assert.equal(pagarSinSaleData.allowed, false);
  assert.equal(pagarSinSaleData.redirectTo, '/ventas/cliente');

  const pagarEnModoCotizar = resolveVentasRouteGuard({
    pathname: '/ventas/pagar',
    cart: sampleCart,
    saleData: { ...validSaleDataContado, saleType: 'Cotizar' },
  });
  assert.equal(pagarEnModoCotizar.allowed, false);
  assert.equal(pagarEnModoCotizar.redirectTo, '/ventas/cotizar');
  assert.equal(pagarEnModoCotizar.forceQuote, true);

  const pagarValido = resolveVentasRouteGuard({
    pathname: '/ventas/pagar',
    cart: sampleCart,
    saleData: validSaleDataContado,
    billingMode: 'INTERNO_PRE_FORMALIZACION',
  });
  assert.equal(pagarValido.allowed, true);
  assert.equal(pagarValido.step, 3);
  assert.equal(pagarValido.redirectTo, null);

  // Al completar la venta en StepPago, mantiene /ventas/pagar visible hasta pulsar FINALIZAR
  const pagarCompletado = resolveVentasRouteGuard({
    pathname: '/ventas/pagar',
    cart: sampleCart,
    saleData: validSaleDataContado,
    saleCompleted: true,
  });
  assert.equal(pagarCompletado.allowed, true);
  assert.equal(pagarCompletado.step, 3);
});

test('resolveCrmPosTargetRoute decide entre /ventas/cliente y /ventas/productos al pulsar Enviar a POS', () => {
  const completePreload = {
    oportunidadId: 'OPP-101',
    sucursalId: '1',
    preloadedClient: {
      name: 'Constructora Andina SAC',
      docType: 'RUC',
      docNumber: '20600000002',
    },
    cart: sampleCart,
  };
  assert.equal(resolveCrmPosTargetRoute(completePreload), '/ventas/cliente');

  // Sin cliente válido -> /ventas/productos
  assert.equal(
    resolveCrmPosTargetRoute({
      ...completePreload,
      preloadedClient: { name: 'Clientes Varios', docType: '-', docNumber: '-' },
    }),
    '/ventas/productos',
  );

  // Carrito vacío o cantidad cero -> /ventas/productos
  assert.equal(
    resolveCrmPosTargetRoute({ ...completePreload, cart: [] }),
    '/ventas/productos',
  );

  // Producto con variantes en catálogo sin varianteId resuelta -> /ventas/productos
  const catalogWithVariants = {
    productos: [
      {
        id: 101,
        nombre: 'Polo Algodón Pima',
        tipoProducto: 'VARIANTES',
        variantes: [{ id: 'v-s-negro', talla: 'S', color: 'Negro', stock: 10, precio: 50 }],
      },
    ],
  };
  assert.equal(resolveCrmPosTargetRoute(completePreload, catalogWithVariants), '/ventas/productos');

  // Mismo producto pero con varianteId ya resuelta -> /ventas/cliente
  const resolvedVariantPreload = {
    ...completePreload,
    cart: [
      {
        item: {
          id: '101::v-s-negro',
          parentProductId: 101,
          varianteId: 'v-s-negro',
          nombre: 'Polo Algodón Pima (S / Negro)',
          nombreBase: 'Polo Algodón Pima',
          precio: 50,
          _type: 'Producto',
        },
        qty: 2,
      },
    ],
  };
  assert.equal(resolveCrmPosTargetRoute(resolvedVariantPreload, catalogWithVariants), '/ventas/cliente');
});

test('validateQuoteForCRM valida cliente identificado y carrito con ítems', () => {
  assert.match(validateQuoteForCRM({ client: validClientDni, cart: [] }), /carrito/i);
  assert.match(
    validateQuoteForCRM({
      client: { nombre: 'Clientes Varios', docType: '-', documento: '-' },
      cart: sampleCart,
    }),
    /cliente válido/i,
  );
  assert.match(
    validateQuoteForCRM({
      client: { nombre: 'Pedro', docType: 'DNI', documento: '12345678' }, // serie consecutiva prohibida
      cart: sampleCart,
    }),
    /cliente válido/i,
  );

  assert.equal(validateQuoteForCRM({ client: validClientDni, cart: sampleCart }), '');
  assert.equal(validateQuoteForCRM({ client: validClientRuc, cart: sampleCart }), '');
  assert.equal(
    validateQuoteForCRM({
      client: { nombre: 'Jean Dupont', docType: 'PASAPORTE', documento: 'AB984512' },
      cart: sampleCart,
    }),
    '',
  );
});

test('buildQuoteSignature es determinista, ignora el orden de líneas y cambia ante modificaciones reales', () => {
  const sigA = buildQuoteSignature({
    client: validClientDni,
    cart: sampleCart,
    sucursalId: '1',
    total: 118,
    discountAmt: 0,
  });
  const sigReversed = buildQuoteSignature({
    client: { ...validClientDni, nombre: '  rodrigo ', apellidos: 'GARCÍA  ' },
    cart: [...sampleCart].reverse(),
    sucursalId: '1',
    total: 118,
    discountAmt: 0,
  });
  assert.equal(sigA, sigReversed);

  const sigDifferentQty = buildQuoteSignature({
    client: validClientDni,
    cart: [{ ...sampleCart[0], qty: 3 }, sampleCart[1]],
    sucursalId: '1',
    total: 168,
    discountAmt: 0,
  });
  assert.notEqual(sigA, sigDifferentQty);

  const sigDifferentClient = buildQuoteSignature({
    client: validClientRuc,
    cart: sampleCart,
    sucursalId: '1',
    total: 118,
    discountAmt: 0,
  });
  assert.notEqual(sigA, sigDifferentClient);

  const sigDifferentBranch = buildQuoteSignature({
    client: validClientDni,
    cart: sampleCart,
    sucursalId: '2',
    total: 118,
    discountAmt: 0,
  });
  assert.notEqual(sigA, sigDifferentBranch);
});

test('adelanto inicial en crédito soporta métodos dinámicos de EmpresaContext y selección de cuenta financiera', () => {
  const normalizedMethods = normalizeMetodosPagoList([
    ...DEFAULT_METODOS_PAGO,
    { id: 'mp-custom', nombre: 'Depósito BBVA', codigo: 'DEPOSITO', activo: true, disponible_en_pos: true, es_efectivo: false, modo_enrutamiento: 'CUENTA_CORPORATIVA', cuenta_corporativa_id: 'CF-000002' },
    { id: 'mp-disabled', nombre: 'Inactivo', codigo: 'OTRO', activo: false, disponible_en_pos: true },
    { id: 'mp-teso-only', nombre: 'Solo Tesorería', codigo: 'TRANSFERENCIA', activo: true, disponible_en_pos: false },
  ]);

  const posMethods = getActivePosPaymentMethods(normalizedMethods);
  assert.equal(posMethods.some((m) => m.id === 'mp-custom'), true);
  assert.equal(posMethods.some((m) => m.id === 'mp-disabled'), false);
  assert.equal(posMethods.some((m) => m.id === 'mp-teso-only'), false);

  // Fallback seguro si no hubiera métodos activos
  const fallbackMethods = getActivePosPaymentMethods([]);
  assert.equal(fallbackMethods.length, 1);
  assert.equal(fallbackMethods[0].es_efectivo, true);

  const cuentas = [
    { id: 'CF-000001', nombre: 'Caja Fuerte Sede 1', sucursal_id: '1', es_corporativa: false, moneda: 'PEN', activa: true },
    { id: 'CF-000002', nombre: 'BCP Corporativa', sucursal_id: null, es_corporativa: true, moneda: 'PEN', activa: true },
    { id: 'CF-000003', nombre: 'Yape Sede 1', sucursal_id: '1', es_corporativa: false, moneda: 'PEN', activa: true },
    { id: 'CF-000004', nombre: 'Caja Sede 2', sucursal_id: '2', es_corporativa: false, moneda: 'PEN', activa: true },
    { id: 'CF-000005', nombre: 'Cuenta USD', sucursal_id: null, es_corporativa: true, moneda: 'USD', activa: true },
    { id: 'CF-000006', nombre: 'Inactiva Sede 1', sucursal_id: '1', es_corporativa: false, moneda: 'PEN', activa: false },
  ];

  const cuentasSede1 = getAvailablePosAccounts(cuentas, '1');
  assert.deepEqual(cuentasSede1.map((c) => c.id), ['CF-000001', 'CF-000002', 'CF-000003']);

  // Preselección automática por resolveAccountForPaymentMethod
  const digitalMethod = posMethods.find((m) => m.id === 'digital');
  const cashMethod = posMethods.find((m) => m.id === 'cash');
  assert.equal(resolveAccountForPaymentMethod(cashMethod, '1', cuentasSede1), null);
  assert.equal(resolveAccountForPaymentMethod(digitalMethod, '1', cuentasSede1)?.id, 'CF-000003');

  // validateSale acepta método dinámico no-efectivo cuando incluye cuenta destino, y bloquea si falta cuenta destino
  const dueDate = addDaysIso(todayLima(), 30);
  const cuotas = generateVentaAlCredito(200, 2, dueDate);

  const errMissingAccount = validateSale(
    {
      saleType: 'Ticket',
      client: validClientRuc,
      total: 300,
      condicion_pago: 'CREDITO',
      adelanto_monto: 100,
      adelanto_metodo: 'Depósito BBVA',
      adelanto_metodo_id: 'mp-custom',
      adelanto_es_efectivo: false,
      adelanto_cuenta_id: null,
      venta_al_credito: cuotas,
    },
    'INTERNO_PRE_FORMALIZACION',
  );
  assert.match(errMissingAccount, /cuenta financiera destino/i);

  const okWithChosenAccount = validateSale(
    {
      saleType: 'Ticket',
      client: validClientRuc,
      total: 300,
      condicion_pago: 'CREDITO',
      adelanto_monto: 100,
      adelanto_metodo: 'Depósito BBVA',
      adelanto_metodo_id: 'mp-custom',
      adelanto_es_efectivo: false,
      adelanto_cuenta_id: 'CF-000002',
      venta_al_credito: cuotas,
    },
    'INTERNO_PRE_FORMALIZACION',
  );
  assert.equal(okWithChosenAccount, '');
});
