# Contexto del Proyecto: App «Menú Semanal · Plan Déficit 2.150 kcal»

Este documento resume toda la información nutricional, el inventario real de cocina y los requisitos técnicos de la aplicación web desarrollada para continuar editándola en **Google AI Studio**.

---

## 1. Perfil del Usuario y Objetivos

* **Peso actual (en ayunas y en calzoncillos):** 90,5 kg
* **Peso objetivo:** 75,0 kg
* **Objetivo calórico diario:** ~2.150 kcal (déficit moderado y sostenible)
* **Objetivo proteico diario:** ~150 g de proteína/día (para proteger masa muscular y mantener saciedad)
* **Estilo de dieta preferido:** Comidas simples, rápidas, de bajo esfuerzo en cocina y fáciles de mantener en el día a día.

### Rutina Semanal de Entrenamiento
* **Lunes, Miércoles y Viernes:** Carrera (rodajes en el Turia)
* **Martes y Jueves:** Fuerza en el gimnasio (pesas / dominadas)
* **Sábado:** Piscina y sauna
* **Domingo:** Descanso

### Suplementación Diaria
1. **Creatina** (Mañana / desayuno)
2. **Omega-3 (1.ª perla)** (Comida)
3. **Omega-3 (2.ª perla)** (Cena)
4. **Vitamina D3** (Con comida)
5. **Espirulina + B12** (Mañana / comida)
6. **Citrato de Magnesio** (Noche / cena)

---

## 2. Inventario Real de Cocina (Nevera, Congelador y Despensa)

### Proteínas frescas
* Salmón fresco: 400 g *(prioridad 48 h)*
* Huevos: 20 uds
* Contramuslo de pollo: 2 bandejas × 550 g *(congelar 1 bandeja)*
* Pechuga de pollo: 2 bandejas × 570 g *(congelar 1 bandeja)*
* Carne picada de vacuno: 1 kg *(congelar 500 g en 2 bolsas)*
* Pechuga de pollo 95% carne: 100 g
* Pechuga de pollo finas lonchas ahumado 93%: 150 g

### Congelador
* Pisto congelado: 2 bolsas × 500 g
* Lomo de cerdo congelado: 1 bandeja de 560 g
* Hamburguesas de vaca madurada (Mercadona): 2 uds × 180 g

### Verduras y Fruta
* Espinacas: 1 bolsa de 275 g
* Brotes de canónigos: 2 bolsas × 100 g
* Boniato para microondas: 4 bolsas × 400 g
* Peras: 1 bandeja de 1 kg
* Uvas sin pepitas: 1 kg
* Aguacates: 4 uds
* Kiwis: 4 uds
* Limones: varios
* Zanahorias: 1 bolsa de 1 kg
* Mazorcas naturales: 2 uds
* Tomates: 6 uds

### Lácteos
* Mozzarella: 4 paquetes × 200 g
* Yogures naturales: 8 uds
* Queso de Burgos: 10 cubitos pequeños

### Despensa y Varios
* Pan integral casero: 1 pieza
* Pan crujiente con semillas de sésamo: 2 paquetes × 240 g
* Panela
* Nueces (pocas)
* Crema de cacahuete

---

## 3. Arquitectura y Requisitos Técnicos de la App (`menu_semanal_app.html`)

La aplicación está pensada para ejecutarse en **Sitecase (iOS WebView)** y en navegadores móviles como un archivo HTML local.

### Reglas Técnicas Obligatorias
1. **Archivo único 100% autónomo:** Todo el HTML, CSS y JavaScript debe ir en un solo archivo `.html`, sin CDNs externos (nada de Tailwind CDN, Google Fonts externas ni librerías externas) para evitar pantallas en blanco en Sitecase.
2. **Almacenamiento seguro:** Wrapper sobre `localStorage` con respaldo en memoria (`memoryStore`) para evitar fallos si el WebView de iOS restringe el almacenamiento.
3. **Diseño móvil nativo (Dark Mode):** Interfaz oscura (`#0b111b` / `#131c2b`), acentos en verde esmeralda (`#10b981`) y cian (`#38bdf8`), barra de navegación inferior fija con `safe-area-inset-bottom` y sin `confirm()`/`alert()` nativos.

### Estructura de las 4 Pestañas
1. **📋 Menú:**
   * Selector superior de 7 días (L–D) con indicador visual de progreso y apertura automática en el día actual.
   * Barras de progreso en tiempo real hacia **2.150 kcal** y **150 g de proteína**.
   * Alertas diarias de conservación/congelación.
   * 4 comidas por día (Desayuno, Comida, Merienda, Cena), cada una con **3 opciones equivalentes** rotables con el botón **🔄 Cambiar**, basadas exclusivamente en el inventario real.
   * Sección de **Extras y platos escaneados** (sumados desde Escáner IA o Improvisar).
   * Chips interactivos de suplementación diaria y botón de reseteo del día.
2. **🧊 Nevera:**
   * Alerta destacada de conservación (qué consumir en 48 h y qué congelar).
   * Formulario para añadir nuevos artículos.
   * Checklist tachable organizado por categorías.
3. **⚡ Improvisar:**
   * Armador rápido de platos con catálogo de ingredientes reales del inventario, selector de gramos/unidades (`+` / `−`), cálculo en vivo de kcal/proteína y botón para sumar directamente al día activo.
   * Registro de **peso en ayunas** (90,5 kg → 75,0 kg) con barra de progreso y **gráfico SVG inline** (sin librerías).
4. **📸 Escáner IA (Gemini API):**
   * Botones separados para **Hacer foto** (`capture="environment"`) y **Elegir de galería**.
   * Compresión automática de imagen en un `<canvas>` oculto a máx. 1024 px en `image/jpeg` (calidad 0.78) para evitar límites de memoria/peso en iOS.
   * Campo de nota opcional (gramos, aceite, salsas).
   * **Configuración de API Key:** Compatible con claves gratuitas de Google AI Studio (`AQ...` y `AIza...`), con botón **Guardar** y **🔍 Probar clave**. *(Nota: mantener la API Key siempre fuera del código fuente).*
   * **Motor anti-404 (Auto-Discovery + Fallback):**
     * Consulta `GET /v1beta/models?key=...` para detectar los modelos compatibles con `generateContent`, excluyendo modelos TTS/imagen/audio/embedding y priorizando la familia Flash (`gemini-2.5-flash`, `gemini-2.5-flash-lite`, `gemini-2.0-flash`, etc.).
     * Si una llamada devuelve `HTTP 404`, salta automáticamente al siguiente modelo de la lista.
     * Muestra en pantalla el nombre del modelo activo o el mensaje de error HTTP exacto devuelto por Google.
   * **Salida estructurada JSON:** Devuelve `nombre_plato`, `calorias`, `proteina_g`, `hidratos_g`, `grasas_g`, `ingredientes[]` y `consejo_deficit`, con botón para sumar al día actual y guardar en el historial reutilizable.

---

## 4. Próximos Pasos Sugeridos en AI Studio
* Adjuntar este documento junto con el archivo `menu_semanal_app.html` actual en Google AI Studio.
* Indicar a AI Studio qué mejoras quieres añadir (por ejemplo: exportar/importar copia de seguridad JSON, ajustar recetas, añadir lista de la compra automática o nuevas métricas).