import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canUseCashSession,
  findCashSession,
  findOpenBranchCashSessions,
  getBranchCashLimit,
  canOpenCashSession,
} from '../src/utils/cashSession.js';
import { resolvePosAccessState } from '../src/utils/saleRules.js';

const session = { id: 'CAJA-1', estado: 'Abierto', usuarioId: '1', sucursalId: '2', terminal_id: 'TERM-A', ip_detectada: '10.0.0.1' };
const user = { id: 1, rol: 'CAJERO', sucursal_id: '2' };

test('caja abierta habilita exclusivamente dueño, sucursal y terminal; cerrar la bloquea', () => {
  assert.equal(canUseCashSession(session, user, { terminal_id: 'TERM-A' }, '2'), true);
  assert.equal(canUseCashSession({ ...session, estado: 'Cerrado' }, user, { terminal_id: 'TERM-A' }, '2'), false);
  assert.equal(canUseCashSession(session, { ...user, id: 2 }, { terminal_id: 'TERM-A' }, '2'), false);
  assert.equal(canUseCashSession(session, user, { terminal_id: 'TERM-B', ip_detectada: '10.0.0.1' }, '2'), false);
  assert.equal(canUseCashSession(session, user, { terminal_id: 'TERM-A' }, '1'), false);
  assert.equal(canUseCashSession({ ...session, terminal_id: null }, user, { terminal_id: 'TERM-A' }, '2'), false);
});

test('nunca toma una caja de otra sucursal como respaldo', () => {
  assert.equal(findCashSession([session], '1'), null);
  assert.equal(findCashSession([session], '2'), session);
  assert.equal(findCashSession([{ ...session, estado: 'Cerrado' }], '2'), null);
});

test('findCashSession discrimina correctamente por usuarioId en multisucursal / multi-caja', () => {
  const session1 = { id: 'CAJA-1', estado: 'Abierto', usuarioId: '10', sucursalId: '1', terminal_id: 'TERM-1' };
  const session2 = { id: 'CAJA-2', estado: 'Abierto', usuarioId: '20', sucursalId: '1', terminal_id: 'TERM-2' };
  const sessions = [session1, session2];

  // Búsqueda por userId específico
  assert.equal(findCashSession(sessions, '1', '10'), session1);
  assert.equal(findCashSession(sessions, '1', '20'), session2);
  assert.equal(findCashSession(sessions, '1', '30'), null); // Usuario 30 no tiene caja abierta

  // Búsqueda general sin userId (compatibilidad histórica: retorna primera abierta de la sede)
  assert.equal(findCashSession(sessions, '1'), session1);
});

test('getBranchCashLimit lee correctamente la configuración de terminales simultáneas', () => {
  const branches = [
    { id: '1', nombre: 'Sede Principal', limiteCajasSimultaneas: 3 },
    { id: '2', nombre: 'Sede Norte', limiteCajasSimultaneas: 1 },
    { id: '3', nombre: 'Sede Sur' }, // Sin límite explícito -> fallback
  ];

  assert.equal(getBranchCashLimit('1', branches), 3);
  assert.equal(getBranchCashLimit('2', branches), 1);
  assert.equal(getBranchCashLimit('3', branches), 1);
  assert.equal(getBranchCashLimit('1', []), 2); // Default Sede Principal
});

test('canOpenCashSession permite múltiples cajeros simultáneos hasta el límite y bloquea excesos', () => {
  const branches = [
    { id: '1', nombre: 'Sede Principal', limiteCajasSimultaneas: 2 },
    { id: '2', nombre: 'Sede Norte', limiteCajasSimultaneas: 1 },
  ];

  const session1 = { id: 'CAJA-1', estado: 'Abierto', usuarioId: '1', sucursalId: '1', terminal_id: 'TERM-1' };
  const session2 = { id: 'CAJA-2', estado: 'Abierto', usuarioId: '2', sucursalId: '1', terminal_id: 'TERM-2' };

  // 1. En Sede Principal con 0 cajas abiertas, Cajero 1 puede abrir
  const res1 = canOpenCashSession({ sessions: [], branchId: '1', userId: '1', branchesList: branches });
  assert.equal(res1.allowed, true);
  assert.equal(res1.limit, 2);

  // 2. Con Cajero 1 abierto (1/2), Cajero 2 puede abrir simultáneamente en Sede Principal
  const res2 = canOpenCashSession({ sessions: [session1], branchId: '1', userId: '2', branchesList: branches });
  assert.equal(res2.allowed, true);
  assert.equal(res2.openCount, 1);

  // 3. Con Cajero 1 abierto, Cajero 1 NO puede abrir otra caja a la vez (mismo usuario)
  const resDuplicate = canOpenCashSession({ sessions: [session1], branchId: '1', userId: '1', branchesList: branches });
  assert.equal(resDuplicate.allowed, false);
  assert.equal(resDuplicate.reason, 'USER_ALREADY_OPEN');

  // 4. Con Cajero 1 y Cajero 2 abiertos (2/2), Cajero 3 es bloqueado por límite de sucursal
  const resBlocked = canOpenCashSession({ sessions: [session1, session2], branchId: '1', userId: '3', branchesList: branches });
  assert.equal(resBlocked.allowed, false);
  assert.equal(resBlocked.reason, 'BRANCH_LIMIT_REACHED');

  // 5. Si la sucursal amplía su límite a 3, Cajero 3 ahora sí puede abrir
  const branchesUpdated = [
    { id: '1', nombre: 'Sede Principal', limiteCajasSimultaneas: 3 },
  ];
  const resAllowedAfterLimitIncrease = canOpenCashSession({
    sessions: [session1, session2],
    branchId: '1',
    userId: '3',
    branchesList: branchesUpdated,
  });
  assert.equal(resAllowedAfterLimitIncrease.allowed, true);
});

test('resolvePosAccessState no bloquea a un segundo cajero con error de otra terminal si aún no ha abierto su caja', () => {
  const session1 = { id: 'CAJA-1', estado: 'Abierto', usuarioId: '1', sucursalId: '1', terminal_id: 'TERM-1', ip_detectada: '192.168.1.10' };
  const cajaSesiones = [session1];

  // Cajero 1 en TERM-1 puede operar
  const accessCajero1 = resolvePosAccessState({
    cajaSesiones,
    activeBranchCajaSesion: session1,
    canOperatePOS: true,
    isTerminalBlocked: false,
    terminalInfo: { terminal_id: 'TERM-1' },
    sucursalId: '1',
    user: { id: '1' },
  });
  assert.equal(accessCajero1.locked, false);

  // Cajero 2 en TERM-2 aún no ha abierto caja: debe ver "Turno Cerrado" (CLOSED), NUNCA "Caja bloqueada en otra IP" (OTHER_DEVICE)
  const accessCajero2BeforeOpen = resolvePosAccessState({
    cajaSesiones,
    activeBranchCajaSesion: null,
    canOperatePOS: false,
    isTerminalBlocked: false,
    terminalInfo: { terminal_id: 'TERM-2' },
    sucursalId: '1',
    user: { id: '2' },
  });
  assert.equal(accessCajero2BeforeOpen.locked, true);
  assert.equal(accessCajero2BeforeOpen.reasonType, 'CLOSED');

  // Una vez que Cajero 2 abre su turno en TERM-2, ambos pueden operar simultáneamente sin interferencia
  const session2 = { id: 'CAJA-2', estado: 'Abierto', usuarioId: '2', sucursalId: '1', terminal_id: 'TERM-2', ip_detectada: '192.168.1.20' };
  const allSessions = [session1, session2];

  const accessCajero2AfterOpen = resolvePosAccessState({
    cajaSesiones: allSessions,
    activeBranchCajaSesion: session2,
    canOperatePOS: true,
    isTerminalBlocked: false,
    terminalInfo: { terminal_id: 'TERM-2' },
    sucursalId: '1',
    user: { id: '2' },
  });
  assert.equal(accessCajero2AfterOpen.locked, false);

  // Si Cajero 2 intenta abrir desde TERM-3, se detecta el cambio no autorizado de dispositivo (OTHER_DEVICE)
  const accessCajero2WrongTerminal = resolvePosAccessState({
    cajaSesiones: allSessions,
    activeBranchCajaSesion: session2,
    canOperatePOS: true,
    isTerminalBlocked: false,
    terminalInfo: { terminal_id: 'TERM-3' },
    sucursalId: '1',
    user: { id: '2' },
  });
  assert.equal(accessCajero2WrongTerminal.locked, true);
  assert.equal(accessCajero2WrongTerminal.reasonType, 'OTHER_DEVICE');
});

