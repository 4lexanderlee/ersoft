---
name: nubefact-pse-json
description: Contrato oficial de integración con Nubefact API JSON V1 para emisión, consulta y anulación de comprobantes electrónicos SUNAT.
---
# Contrato Nubefact API JSON V1
1. **Autenticación:** Todas las peticiones son `POST` a la `RUTA` de la empresa con headers `Authorization: <TOKEN>` y `Content-Type: application/json` en codificación `UTF-8`. Escapar siempre comillas dobles (`\"`) dentro de descripciones o direcciones.
2. **4 Operaciones soportadas:**
   - `generar_comprobante`
   - `consultar_comprobante`
   - `generar_anulacion` (requiere `motivo` obligatorio)
   - `consultar_anulacion`
3. **Mapeo de códigos clave:**
   - `tipo_de_comprobante`: `1` = Factura (`F...`), `2` = Boleta (`B...`), `3` = Nota de Crédito, `4` = Nota de Débito.
   - `cliente_tipo_de_documento`: `"6"` = RUC, `"1"` = DNI, `"-"` = Varios (solo Boletas <= S/ 700), `"4"` = CE, `"7"` = Pasaporte.
   - `moneda`: `1` = Soles, `2` = Dólares. Formato de fechas: `DD-MM-YYYY`.
   - `unidad_de_medida` por ítem: `"NIU"` (Producto), `"ZZ"` (Servicio).
   - `tipo_de_igv` por ítem: `1` = Gravado Oneroso (18%), `8` = Exonerado, `9` = Inafecto.
   - `venta_al_credito`: arreglo de cuotas `[{ "cuota": 1, "fecha_de_pago": "DD-MM-YYYY", "importe": 100.00 }]`.
4. **Campos a guardar de la respuesta:** `aceptada_por_sunat`, `enlace`, `enlace_del_pdf`, `enlace_del_xml`, `enlace_del_cdr`, `codigo_hash`, `cadena_para_codigo_qr`, `sunat_responsecode` y `sunat_description`.
5. **Modo Pre-Formalización:** Si `empresa.modo_facturacion == 'INTERNO_PRE_FORMALIZACION'` o el comprobante es `NV01`, NO llamar a Nubefact y guardar `estado_sunat = 'NO_APLICA'`[cite: 3, 8].