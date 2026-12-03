export const isOpenCashSession = session => ['ABIERTO', 'ABIERTA'].includes(String(session?.estado || '').toUpperCase());

/**
 * Encuentra la sesión de caja abierta para una sucursal.
 * Si se especifica userId, busca la sesión activa perteneciente a ese usuario en dicha sucursal.
 * Si userId es null/undefined, devuelve la primera sesión activa en la sucursal (para compatibilidad).
 */
export const findCashSession = (sessions, branchId, userId = null) => {
  if (!Array.isArray(sessions)) return null;
  if (userId !== null && userId !== undefined) {
    return sessions.find(session =>
      isOpenCashSession(session)
      && String(session.sucursalId ?? session.sucursal_id) === String(branchId)
      && String(session.usuarioId) === String(userId)
    ) || null;
  }
  return sessions.find(session =>
    isOpenCashSession(session)
    && String(session.sucursalId ?? session.sucursal_id) === String(branchId)
  ) || null;
};

export const canUseCashSession = (session, user, terminal, branchId) => Boolean(
  session && user && isOpenCashSession(session)
  && String(session.sucursalId ?? session.sucursal_id) === String(branchId)
  && (user.rol === 'MASTER' || String(user.sucursal_id ?? user.sucursalId) === String(branchId))
  && String(session.usuarioId) === String(user.id)
  && session.terminal_id && session.terminal_id === terminal?.terminal_id
);

/**
 * Retorna todas las sesiones de caja abiertas para una sucursal específica.
 */
export const findOpenBranchCashSessions = (sessions, branchId) => {
  if (!Array.isArray(sessions)) return [];
  return sessions.filter(session =>
    isOpenCashSession(session)
    && String(session.sucursalId ?? session.sucursal_id) === String(branchId)
  );
};

/**
 * Obtiene el límite configurado de cajas/terminales simultáneas para una sucursal.
 */
export const getBranchCashLimit = (branchId, branchesList = null) => {
  let branches = branchesList;
  if (!branches) {
    try {
      branches = JSON.parse(localStorage.getItem('ersoft_sucursales')) || [];
    } catch {
      branches = [];
    }
  }
  const branch = Array.isArray(branches) ? branches.find(b => String(b.id) === String(branchId)) : null;
  const rawLimit = branch?.limiteCajasSimultaneas ?? branch?.limite_cajas_simultaneas;
  const parsed = Number(rawLimit);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : (String(branchId) === '1' ? 2 : 1);
};

/**
 * Valida si un usuario puede aperturar una nueva caja en una sucursal respetando
 * el límite de cajas simultáneas configurado en Empresa > Sucursales.
 */
export const canOpenCashSession = ({ sessions, branchId, userId, maxAllowed = null, branchesList = null }) => {
  if (!Array.isArray(sessions)) {
    return { allowed: true, openCount: 0, limit: 1, openSessions: [] };
  }

  // 1. El mismo usuario no puede tener más de una caja abierta a la vez
  const userOpenSession = sessions.find(s => isOpenCashSession(s) && String(s.usuarioId) === String(userId));
  if (userOpenSession) {
    return {
      allowed: false,
      reason: 'USER_ALREADY_OPEN',
      message: 'Ya tienes un turno de caja abierto. Debes cerrar tu turno actual antes de abrir uno nuevo.',
      openCount: 1,
      limit: maxAllowed || 1,
      userOpenSession,
    };
  }

  // 2. Verificar cuántas cajas están activas en esta sucursal contra el límite asignado
  const branchOpenSessions = findOpenBranchCashSessions(sessions, branchId);
  const limit = maxAllowed !== null && maxAllowed !== undefined
    ? Number(maxAllowed)
    : getBranchCashLimit(branchId, branchesList);
  const effectiveLimit = Math.max(1, limit || 1);

  if (branchOpenSessions.length >= effectiveLimit) {
    return {
      allowed: false,
      reason: 'BRANCH_LIMIT_REACHED',
      message: `Esta sucursal ha alcanzado el límite máximo de ${effectiveLimit} caja(s)/terminal(es) simultánea(s) activa(s) (${branchOpenSessions.length} abierta(s)). Cierra un turno o aumenta el límite en Empresa > Sucursales.`,
      openCount: branchOpenSessions.length,
      limit: effectiveLimit,
      openSessions: branchOpenSessions,
    };
  }

  return {
    allowed: true,
    openCount: branchOpenSessions.length,
    limit: effectiveLimit,
    openSessions: branchOpenSessions,
  };
};

