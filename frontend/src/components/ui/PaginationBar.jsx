import React from 'react';
import { useDS } from '../../hooks/useDS';
import Btn from './Btn';

/**
 * Reusable pagination bar matching ERSOFT Tesorería design.
 *
 * @param {number} currentPage - 1-based current page
 * @param {number} totalItems - total count of items
 * @param {number} pageSize - items per page (default: 25)
 * @param {function} onPageChange - callback with new page number (1-based)
 * @param {string} itemLabel - noun for items (default: 'registros')
 * @param {string} className - optional extra classes
 */
const PaginationBar = ({
  currentPage = 1,
  totalItems = 0,
  pageSize = 25,
  onPageChange,
  itemLabel = 'registros',
  className = '',
}) => {
  const ds = useDS();

  if (totalItems <= 0) return null;

  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const start = (safePage - 1) * pageSize + 1;
  const end = Math.min(safePage * pageSize, totalItems);

  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-t ${ds.divider} ${ds.cardBg} ${className}`}>
      <span className={`text-xs font-semibold ${ds.muted}`}>
        Mostrando {start} - {end} de {totalItems} {itemLabel}
      </span>
      <div className="flex items-center gap-2">
        <Btn
          variant="secondary"
          size="sm"
          disabled={safePage <= 1}
          onClick={() => onPageChange && onPageChange(Math.max(1, safePage - 1))}
        >
          Anterior
        </Btn>
        <span className={`text-xs font-bold px-3 py-1.5 rounded-xl border ${ds.cardFlat} ${ds.text}`}>
          Página {safePage} de {totalPages}
        </span>
        <Btn
          variant="secondary"
          size="sm"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange && onPageChange(Math.min(totalPages, safePage + 1))}
        >
          Siguiente
        </Btn>
      </div>
    </div>
  );
};

export default PaginationBar;
