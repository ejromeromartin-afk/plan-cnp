import React from 'react';

interface ExerciseSvgProps {
  name: string;
}

export const ExerciseSvg: React.FC<ExerciseSvgProps> = ({ name }) => {
  switch (name) {
    case 'catcamel':
      return (
        <svg viewBox="0 0 320 150" fill="none" className="w-full max-w-[340px] h-auto max-h-[168px]" aria-label="Ilustración Gato-Camello">
          <rect x="20" y="128" width="280" height="6" rx="3" fill="#223047" />
          <g stroke="#38bdf8" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M52 126 V98 H74" />
            <path d="M74 98 Q96 64 118 92" />
            <path d="M118 92 V126" />
            <circle cx="132" cy="100" r="9" fill="#38bdf8" stroke="none" />
          </g>
          <path d="M88 64 Q96 52 106 62" stroke="#10b981" strokeWidth="3" strokeLinecap="round" />
          <text x="92" y="42" fill="#94a3b8" fontSize="10.5" fontWeight="700" textAnchor="middle">EXHALA · ARQUEA</text>
          <g stroke="#60a5fa" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M186 126 V98 H208" />
            <path d="M208 98 Q230 112 252 92" />
            <path d="M252 92 V126" />
            <circle cx="268" cy="84" r="9" fill="#60a5fa" stroke="none" />
          </g>
          <path d="M230 82 V98" stroke="#f59e0b" strokeWidth="3" strokeLinecap="round" />
          <text x="232" y="42" fill="#94a3b8" fontSize="10.5" fontWeight="700" textAnchor="middle">INHALA · EXTIENDE</text>
        </svg>
      );
    case 'psoas':
      return (
        <svg viewBox="0 0 320 150" fill="none" className="w-full max-w-[340px] h-auto max-h-[168px]" aria-label="Ilustración Estiramiento de Psoas">
          <rect x="30" y="130" width="260" height="6" rx="3" fill="#223047" />
          <circle cx="164" cy="36" r="11" fill="#38bdf8" />
          <g stroke="#38bdf8" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M164 50 V94" />
            <path d="M164 94 H210 V128" />
            <path d="M164 94 L126 128 H94" />
            <path d="M164 62 L196 86" />
          </g>
          <path d="M148 92 Q158 76 174 84" stroke="#10b981" strokeWidth="3.5" strokeLinecap="round" />
          <path d="M132 76 L152 76" stroke="#f59e0b" strokeWidth="3" strokeLinecap="round" />
          <text x="160" y="18" fill="#94a3b8" fontSize="10.5" fontWeight="700" textAnchor="middle">APRIETA GLÚTEO TRASERO · CADERA ADELANTE</text>
        </svg>
      );
    case 'deadbug':
      return (
        <svg viewBox="0 0 320 150" fill="none" className="w-full max-w-[340px] h-auto max-h-[168px]" aria-label="Ilustración Bicho Muerto">
          <rect x="30" y="120" width="260" height="7" rx="3.5" fill="#223047" />
          <circle cx="96" cy="108" r="10" fill="#38bdf8" />
          <g stroke="#38bdf8" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M110 113 H186" />
            <path d="M122 110 L76 92" />
            <path d="M122 110 V66" />
            <path d="M186 113 L186 76 H218" />
            <path d="M186 113 L252 104" />
          </g>
          <path d="M146 126 V136 M146 136 L142 132 M146 136 L150 132" stroke="#10b981" strokeWidth="2.5" strokeLinecap="round" />
          <text x="160" y="28" fill="#94a3b8" fontSize="10.5" fontWeight="700" textAnchor="middle">LUMBAR PEGADA AL SUELO · BRAZO Y PIERNA OPUESTOS</text>
        </svg>
      );
    case 'glutebridge':
      return (
        <svg viewBox="0 0 320 150" fill="none" className="w-full max-w-[340px] h-auto max-h-[168px]" aria-label="Ilustración Puente de Glúteo">
          <rect x="30" y="122" width="260" height="7" rx="3.5" fill="#223047" />
          <circle cx="84" cy="110" r="10" fill="#38bdf8" />
          <g stroke="#38bdf8" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M98 115 L176 74 L218 118" />
            <path d="M112 115 H160" />
          </g>
          <path d="M168 106 V86 M168 86 L162 92 M168 86 L174 92" stroke="#10b981" strokeWidth="3.5" strokeLinecap="round" />
          <text x="160" y="30" fill="#94a3b8" fontSize="10.5" fontWeight="700" textAnchor="middle">EMPUJA TALONES · PAUSA 2" ARRIBA SIN ARQUEAR</text>
        </svg>
      );
    case 'birddog':
      return (
        <svg viewBox="0 0 320 150" fill="none" className="w-full max-w-[340px] h-auto max-h-[168px]" aria-label="Ilustración Bird-Dog">
          <rect x="30" y="126" width="260" height="6" rx="3" fill="#223047" />
          <circle cx="212" cy="70" r="10" fill="#10b981" />
          <g stroke="#10b981" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M128 76 H198" />
            <path d="M192 76 V124" />
            <path d="M198 76 L256 64" />
            <path d="M132 76 V124 H110" />
            <path d="M128 76 L68 74" />
          </g>
          <path d="M162 56 H190 M66 60 H92" stroke="#38bdf8" strokeWidth="2.5" strokeLinecap="round" />
          <text x="160" y="28" fill="#94a3b8" fontSize="10.5" fontWeight="700" textAnchor="middle">CADERA NIVELADA · ABDOMEN FIRME · 2" PAUSA</text>
        </svg>
      );
    case 'scapular':
      return (
        <svg viewBox="0 0 320 150" fill="none" className="w-full max-w-[340px] h-auto max-h-[168px]" aria-label="Ilustración Escápulas e Infraespinoso">
          <line x1="70" y1="24" x2="250" y2="24" stroke="#64748b" strokeWidth="6" strokeLinecap="round" />
          <circle cx="160" cy="64" r="10" fill="#38bdf8" />
          <g stroke="#38bdf8" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M134 26 V64 L148 76 H172 L186 64 V26" />
            <path d="M148 76 L152 114 V138" />
            <path d="M172 76 L168 114 V138" />
          </g>
          <path d="M120 52 V70 M120 70 L115 64 M120 70 L125 64" stroke="#10b981" strokeWidth="3" strokeLinecap="round" />
          <path d="M200 52 V70 M200 70 L195 64 M200 70 L205 64" stroke="#10b981" strokeWidth="3" strokeLinecap="round" />
          <text x="160" y="14" fill="#94a3b8" fontSize="10" fontWeight="700" textAnchor="middle">BRAZOS ESTIRADOS · DEPRIME ESCÁPULAS</text>
        </svg>
      );
    case 'pullup':
      return (
        <svg viewBox="0 0 320 150" fill="none" className="w-full max-w-[340px] h-auto max-h-[168px]" aria-label="Ilustración Dominadas Estrictas">
          <path d="M74 142 V24 H246 V142" stroke="#475569" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="160" cy="18" r="10" fill="#38bdf8" />
          <g stroke="#38bdf8" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M124 24 L132 54 L146 44 H174 L188 54 L196 24" />
            <path d="M148 44 L152 94 L150 132" />
            <path d="M172 44 L168 94 L170 132" />
          </g>
          <path d="M214 96 V50 M214 50 L208 58 M214 50 L220 58" stroke="#10b981" strokeWidth="3.5" strokeLinecap="round" />
          <text x="214" y="114" fill="#10b981" fontSize="10.5" fontWeight="800" textAnchor="middle">EXPLOSIVO</text>
        </svg>
      );
    case 'ohp':
      return (
        <svg viewBox="0 0 320 150" fill="none" className="w-full max-w-[340px] h-auto max-h-[168px]" aria-label="Ilustración Press Militar de Pie">
          <circle cx="160" cy="48" r="10" fill="#38bdf8" />
          <g stroke="#38bdf8" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M144 64 H176 L172 102 H148 Z" fill="#38bdf8" fillOpacity="0.25" />
            <path d="M144 64 L126 48 V26" />
            <path d="M176 64 L194 48 V26" />
            <path d="M150 102 L144 138" />
            <path d="M170 102 L176 138" />
          </g>
          <rect x="114" y="18" width="24" height="9" rx="4" fill="#f59e0b" />
          <rect x="182" y="18" width="24" height="9" rx="4" fill="#f59e0b" />
          <path d="M104 54 V24 M104 24 L99 31 M104 24 L109 31" stroke="#10b981" strokeWidth="3" strokeLinecap="round" />
          <path d="M216 54 V24 M216 24 L211 31 M216 24 L221 31" stroke="#10b981" strokeWidth="3" strokeLinecap="round" />
          <text x="160" y="148" fill="#94a3b8" fontSize="10" fontWeight="700" textAnchor="middle">GLÚTEOS Y CORE APRETADOS · CODOS A 45°</text>
        </svg>
      );
    case 'dbrow':
      return (
        <svg viewBox="0 0 320 150" fill="none" className="w-full max-w-[340px] h-auto max-h-[168px]" aria-label="Ilustración Remo con Mancuerna en Banco">
          <rect x="86" y="96" width="136" height="10" rx="4" fill="#475569" />
          <line x1="102" y1="106" x2="102" y2="136" stroke="#475569" strokeWidth="6" strokeLinecap="round" />
          <line x1="206" y1="106" x2="206" y2="136" stroke="#475569" strokeWidth="6" strokeLinecap="round" />
          <circle cx="216" cy="52" r="10" fill="#38bdf8" />
          <g stroke="#38bdf8" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M126 60 H200" />
            <path d="M196 60 V94" />
            <path d="M132 60 V94 H104" />
            <path d="M126 60 L92 134" />
            <path d="M180 62 L166 86 L154 76" />
          </g>
          <rect x="140" y="72" width="24" height="10" rx="4" fill="#f59e0b" />
          <path d="M156 116 Q168 104 166 88" stroke="#10b981" strokeWidth="3.5" strokeLinecap="round" />
          <text x="160" y="24" fill="#94a3b8" fontSize="10.5" fontWeight="700" textAnchor="middle">ESPALDA NEUTRA · CODO HACIA LA CADERA</text>
        </svg>
      );
    case 'rdl':
      return (
        <svg viewBox="0 0 320 150" fill="none" className="w-full max-w-[340px] h-auto max-h-[168px]" aria-label="Ilustración Peso Muerto Rumano">
          <rect x="40" y="136" width="240" height="5" rx="2.5" fill="#223047" />
          <circle cx="212" cy="50" r="10" fill="#38bdf8" />
          <g stroke="#38bdf8" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M136 66 L198 56" />
            <path d="M136 66 L146 102 L142 134" />
            <path d="M188 58 L178 106" />
          </g>
          <circle cx="178" cy="112" r="12" fill="#f59e0b" fillOpacity="0.3" stroke="#f59e0b" strokeWidth="3.5" />
          <path d="M122 54 L102 64 M102 64 L110 66 M102 64 L106 56" stroke="#10b981" strokeWidth="3" strokeLinecap="round" />
          <text x="160" y="24" fill="#94a3b8" fontSize="10.5" fontWeight="700" textAnchor="middle">CADERA ATRÁS · BARRA PEGADA A LAS PIERNAS</text>
        </svg>
      );
    case 'bench':
      return (
        <svg viewBox="0 0 320 150" fill="none" className="w-full max-w-[340px] h-auto max-h-[168px]" aria-label="Ilustración Press Banca Neutro">
          <rect x="78" y="96" width="146" height="10" rx="4" fill="#475569" />
          <line x1="94" y1="106" x2="94" y2="136" stroke="#475569" strokeWidth="6" strokeLinecap="round" />
          <line x1="208" y1="106" x2="208" y2="136" stroke="#475569" strokeWidth="6" strokeLinecap="round" />
          <circle cx="102" cy="84" r="10" fill="#10b981" />
          <g stroke="#10b981" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M116 90 H196 L216 92 L228 134" />
            <path d="M144 88 V46" />
          </g>
          <rect x="132" y="36" width="24" height="10" rx="4" fill="#f59e0b" />
          <path d="M168 78 V42 M168 42 L162 49 M168 42 L174 49" stroke="#38bdf8" strokeWidth="3" strokeLinecap="round" />
          <text x="160" y="20" fill="#94a3b8" fontSize="10.5" fontWeight="700" textAnchor="middle">AGARRE NEUTRO 45° · ESCÁPULAS RETRAÍDAS</text>
        </svg>
      );
    case 'cablerow':
      return (
        <svg viewBox="0 0 320 150" fill="none" className="w-full max-w-[340px] h-auto max-h-[168px]" aria-label="Ilustración Remo en Polea Baja">
          <rect x="40" y="128" width="240" height="6" rx="3" fill="#223047" />
          <line x1="258" y1="22" x2="258" y2="128" stroke="#475569" strokeWidth="7" strokeLinecap="round" />
          <circle cx="122" cy="48" r="10" fill="#10b981" />
          <g stroke="#10b981" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M122 62 V104 L182 104 L218 118" />
            <path d="M122 72 L152 86 L180 86" />
          </g>
          <line x1="184" y1="86" x2="256" y2="86" stroke="#f59e0b" strokeWidth="3" strokeDasharray="5 3" />
          <path d="M188 70 H152 M152 70 L160 65 M152 70 L160 75" stroke="#38bdf8" strokeWidth="3" strokeLinecap="round" />
          <text x="150" y="24" fill="#94a3b8" fontSize="10.5" fontWeight="700" textAnchor="middle">PECHO ALTO · JUNTA ESCÁPULAS SIN BALANCEO</text>
        </svg>
      );
    case 'bulgarian':
      return (
        <svg viewBox="0 0 320 150" fill="none" className="w-full max-w-[340px] h-auto max-h-[168px]" aria-label="Ilustración Zancada Búlgara">
          <rect x="64" y="96" width="52" height="10" rx="4" fill="#475569" />
          <line x1="74" y1="106" x2="74" y2="136" stroke="#475569" strokeWidth="6" strokeLinecap="round" />
          <line x1="106" y1="106" x2="106" y2="136" stroke="#475569" strokeWidth="6" strokeLinecap="round" />
          <circle cx="164" cy="36" r="10" fill="#10b981" />
          <g stroke="#10b981" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M162 50 L156 90" />
            <path d="M156 90 H200 V134" />
            <path d="M156 90 L132 122 L98 96" />
            <path d="M160 58 V102" />
          </g>
          <rect x="152" y="102" width="16" height="9" rx="3.5" fill="#f59e0b" />
          <path d="M222 80 V112 M222 112 L217 105 M222 112 L227 105" stroke="#38bdf8" strokeWidth="3" strokeLinecap="round" />
          <text x="170" y="18" fill="#94a3b8" fontSize="10.5" fontWeight="700" textAnchor="middle">TORSO LIGERAMENTE INCLINADO · BAJA VERTICAL</text>
        </svg>
      );
    case 'circuit1':
      return (
        <svg viewBox="0 0 320 150" fill="none" className="w-full max-w-[340px] h-auto max-h-[168px]" aria-label="Ilustración Circuito Metabólico">
          <rect x="10" y="16" width="92" height="118" rx="12" fill="#090e17" stroke="#223047" />
          <line x1="34" y1="36" x2="78" y2="36" stroke="#f59e0b" strokeWidth="4" strokeLinecap="round" />
          <circle cx="56" cy="54" r="7" fill="#38bdf8" />
          <path d="M40 38 L46 62 H66 L72 38 M56 62 V96" stroke="#38bdf8" strokeWidth="4" strokeLinecap="round" />
          <text x="56" y="122" fill="#cbd5e1" fontSize="10" fontWeight="700" textAnchor="middle">5A · JALÓN</text>

          <rect x="114" y="16" width="92" height="118" rx="12" fill="#090e17" stroke="#223047" />
          <line x1="128" y1="74" x2="192" y2="74" stroke="#64748b" strokeWidth="4" strokeLinecap="round" />
          <circle cx="160" cy="42" r="7" fill="#38bdf8" />
          <path d="M144 74 L148 56 H172 L176 74 M160 56 V96 L154 106" stroke="#38bdf8" strokeWidth="4" strokeLinecap="round" />
          <text x="160" y="122" fill="#cbd5e1" fontSize="10" fontWeight="700" textAnchor="middle">5B · FONDOS</text>

          <rect x="218" y="16" width="92" height="118" rx="12" fill="#090e17" stroke="#223047" />
          <circle cx="244" cy="76" r="6" fill="#10b981" />
          <path d="M252 80 H294 M252 80 V94 H264" stroke="#10b981" strokeWidth="4" strokeLinecap="round" />
          <line x1="234" y1="96" x2="298" y2="96" stroke="#475569" strokeWidth="3" strokeLinecap="round" />
          <text x="264" y="122" fill="#cbd5e1" fontSize="10" fontWeight="700" textAnchor="middle">5C · FACE+CORE</text>
        </svg>
      );
    case 'circuit2':
      return (
        <svg viewBox="0 0 320 150" fill="none" className="w-full max-w-[340px] h-auto max-h-[168px]" aria-label="Ilustración Circuito Agarre y Resistencia">
          <rect x="10" y="16" width="92" height="118" rx="12" fill="#090e17" stroke="#223047" />
          <line x1="28" y1="34" x2="84" y2="34" stroke="#64748b" strokeWidth="4" strokeLinecap="round" />
          <circle cx="56" cy="52" r="7" fill="#10b981" />
          <path d="M38 36 L44 62 H68 L74 36 M56 62 V96" stroke="#10b981" strokeWidth="4" strokeLinecap="round" />
          <text x="56" y="122" fill="#cbd5e1" fontSize="10" fontWeight="700" textAnchor="middle">5A · NEGATIVAS</text>

          <rect x="114" y="16" width="92" height="118" rx="12" fill="#090e17" stroke="#223047" />
          <circle cx="134" cy="70" r="6" fill="#10b981" />
          <path d="M142 74 L188 92 M146 76 V94" stroke="#10b981" strokeWidth="4" strokeLinecap="round" />
          <line x1="126" y1="96" x2="194" y2="96" stroke="#475569" strokeWidth="3" strokeLinecap="round" />
          <text x="160" y="122" fill="#cbd5e1" fontSize="10" fontWeight="700" textAnchor="middle">5B · FLEXIONES</text>

          <rect x="218" y="16" width="92" height="118" rx="12" fill="#090e17" stroke="#223047" />
          <circle cx="264" cy="40" r="7" fill="#38bdf8" />
          <path d="M264 49 V84 M254 54 V84 M274 54 V84 M260 84 L256 106 M268 84 L272 106" stroke="#38bdf8" strokeWidth="4" strokeLinecap="round" />
          <rect x="247" y="82" width="10" height="12" rx="3" fill="#f59e0b" />
          <rect x="271" y="82" width="10" height="12" rx="3" fill="#f59e0b" />
          <text x="264" y="122" fill="#cbd5e1" fontSize="10" fontWeight="700" textAnchor="middle">5C · GRANJERO</text>
        </svg>
      );
    case 'childpose':
      return (
        <svg viewBox="0 0 320 150" fill="none" className="w-full max-w-[340px] h-auto max-h-[168px]" aria-label="Ilustración Posición del Niño">
          <rect x="30" y="122" width="260" height="7" rx="3.5" fill="#223047" />
          <circle cx="192" cy="108" r="10" fill="#10b981" />
          <g stroke="#10b981" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M104 116 H144 Q130 82 178 98" />
            <path d="M178 98 L244 116" />
          </g>
          <path d="M214 94 L244 102 M110 88 L92 100" stroke="#38bdf8" strokeWidth="3" strokeLinecap="round" />
          <text x="160" y="34" fill="#94a3b8" fontSize="10.5" fontWeight="700" textAnchor="middle">GLÚTEOS A TALONES · RESPIRA PROFUNDO EN LUMBAR</text>
        </svg>
      );
    case 'figure4':
      return (
        <svg viewBox="0 0 320 150" fill="none" className="w-full max-w-[340px] h-auto max-h-[168px]" aria-label="Ilustración Figura 4">
          <rect x="30" y="124" width="260" height="7" rx="3.5" fill="#223047" />
          <circle cx="96" cy="112" r="10" fill="#10b981" />
          <g stroke="#10b981" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M110 116 H188" />
            <path d="M188 116 L176 74 L218 82" />
            <path d="M188 116 L206 90 L176 74" />
            <path d="M126 114 L174 88" />
          </g>
          <path d="M164 62 L144 68" stroke="#38bdf8" strokeWidth="3" strokeLinecap="round" />
          <text x="160" y="30" fill="#94a3b8" fontSize="10.5" fontWeight="700" textAnchor="middle">CRUZA TOBILLO SOBRE RODILLA · TIRA SUAVE AL PECHO</text>
        </svg>
      );
    case 'kneeschest':
    default:
      return (
        <svg viewBox="0 0 320 150" fill="none" className="w-full max-w-[340px] h-auto max-h-[168px]" aria-label="Ilustración Rodillas al Pecho">
          <rect x="30" y="124" width="260" height="7" rx="3.5" fill="#223047" />
          <circle cx="96" cy="110" r="10" fill="#10b981" />
          <g stroke="#10b981" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M110 116 H184" />
            <path d="M184 116 Q192 84 156 80 L182 96" />
            <path d="M126 114 L156 82" />
          </g>
          <path d="M168 62 L148 66" stroke="#38bdf8" strokeWidth="3" strokeLinecap="round" />
          <text x="160" y="30" fill="#94a3b8" fontSize="10.5" fontWeight="700" textAnchor="middle">ABRAZA AMBAS RODILLAS · BALANCEO SUAVE</text>
        </svg>
      );
  }
};
