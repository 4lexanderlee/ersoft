import React, { useState } from 'react';
import { FaSearch, FaPlus, FaChevronDown, FaChevronUp } from 'react-icons/fa';
import { useDS } from '../../hooks/useDS';
import { sanitizeDocNumber } from '../../utils/clientValidations';

const DOC_TYPES = [
  { type: 'DNI', label: 'DNI', maxLength: 8 },
  { type: 'CE', label: 'CE', maxLength: 12 },
  { type: 'RUC', label: 'RUC', maxLength: 11 },
  { type: 'PASAPORTE', label: 'Pasaporte', maxLength: 12 },
];

const sanitizeSearchDoc = (docType, rawValue) => {
  if (docType === 'PASAPORTE') {
    return String(rawValue || '')
      .replace(/[^A-Za-z0-9]/g, '')
      .toUpperCase()
      .slice(0, 12);
  }
  if (docType === 'CE') {
    return String(rawValue || '')
      .replace(/[^A-Za-z0-9]/g, '')
      .toUpperCase()
      .slice(0, 12);
  }
  return sanitizeDocNumber(docType, rawValue);
};

const ClientSearch = ({ onSearch, onAddClick, canSearch = true, canAdd = true }) => {
  const ds = useDS();
  const [docType, setDocType] = useState('DNI');
  const [docNumber, setDocNumber] = useState('');
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);

  const currentTypeConfig = DOC_TYPES.find((t) => t.type === docType) || DOC_TYPES[0];

  const handleInputChange = (e) => {
    const cleaned = sanitizeSearchDoc(docType, e.target.value);
    if (cleaned.length <= currentTypeConfig.maxLength) {
      setDocNumber(cleaned);
    }
  };

  const triggerSearch = () => {
    if (!canSearch) return;
    onSearch?.(docType, docNumber.trim());
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      triggerSearch();
    }
  };

  return (
    <div className="flex gap-2 w-full relative">
      <div className="relative">
        <button
          type="button"
          disabled={!canSearch}
          onClick={() => setIsDropdownOpen((prev) => !prev)}
          className={`flex items-center gap-2 px-4 py-2 border rounded-l-md h-full focus:outline-none focus:ring-2 focus:ring-yellow-500 disabled:opacity-50 ${ds.inputCls}`}
        >
          {currentTypeConfig.label}
          {isDropdownOpen ? <FaChevronUp size={12} /> : <FaChevronDown size={12} />}
        </button>

        {isDropdownOpen && (
          <div className={`absolute top-full left-0 mt-1 w-32 border rounded-md shadow-lg z-20 ${ds.dropBg}`}>
            {DOC_TYPES.map((t) => (
              <button
                type="button"
                key={t.type}
                className={`w-full text-left px-4 py-2 text-sm hover:bg-yellow-500 hover:text-black transition-colors ${ds.text}`}
                onClick={() => {
                  setDocType(t.type);
                  setDocNumber('');
                  setIsDropdownOpen(false);
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="relative flex-1 flex items-center">
        <button
          type="button"
          onClick={triggerSearch}
          disabled={!canSearch}
          title="Buscar cliente"
          className={`absolute left-3 cursor-pointer ${ds.muted} hover:text-yellow-500 transition-colors`}
        >
          <FaSearch />
        </button>
        <input
          type="text"
          disabled={!canSearch}
          value={docNumber}
          onChange={handleInputChange}
          onKeyDown={handleKeyDown}
          placeholder={
            canSearch
              ? `Digite aquí el ${currentTypeConfig.label} o nombre y presione Enter`
              : 'Sin permiso para consultar el directorio de clientes'
          }
          className={`w-full pl-10 pr-4 py-2 border h-full focus:outline-none focus:ring-2 focus:ring-yellow-500 disabled:opacity-60 ${ds.inputCls}`}
        />
      </div>

      <button
        type="button"
        disabled={!canSearch}
        onClick={triggerSearch}
        className="px-4 py-2 rounded-md bg-yellow-500 hover:bg-yellow-400 text-black font-bold text-xs uppercase tracking-wider transition-colors disabled:opacity-50 cursor-pointer"
        title="Buscar en padrón"
      >
        Buscar
      </button>

      {canAdd && (
        <button
          type="button"
          onClick={() => onAddClick?.(docType, docNumber)}
          className={`px-4 py-2 border rounded-r-md transition-colors flex items-center justify-center cursor-pointer ${ds.inputCls} hover:border-yellow-500`}
          title="Agregar Cliente"
        >
          <FaPlus />
        </button>
      )}
    </div>
  );
};

export default ClientSearch;
