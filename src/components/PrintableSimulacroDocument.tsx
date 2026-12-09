import React from 'react';
import { createPortal } from 'react-dom';
import type { PaperSimulacroPack } from '../utils/paperSimulacroBuilder';
import { FormattedQuestionText } from './FormattedQuestionText';

interface OfficialSimulacroCoverSheetProps {
  examCode: string;
  modelo: 'A' | 'B';
  totalQuestions?: number;
  questionPagesCount?: number;
  compactPreview?: boolean;
  className?: string;
}

/**
 * Clean inline SVG Policía Nacional wordmark ("POLICIA === / NACIONAL")
 * in pure black & grey tones so direct A4 printing never depends on external images.
 */
const PoliciaNacionalInlineWordmark: React.FC<{ compactPreview?: boolean }> = ({
  compactPreview = false,
}) => (
  <svg
    viewBox="0 0 212 52"
    role="img"
    aria-label="Policía Nacional"
    className={`block h-auto select-none ${compactPreview ? 'w-[122px]' : 'w-[186px]'}`}
  >
    <text
      x="0"
      y="22"
      fill="#111111"
      fontFamily="Arial, Helvetica, sans-serif"
      fontWeight="900"
      fontSize="23"
      textLength="134"
      lengthAdjust="spacingAndGlyphs"
    >
      POLICIA
    </text>
    {/* Official double horizontal bars to the right of POLICIA */}
    <rect x="142" y="5" width="70" height="8" fill="#8f8f8f" />
    <rect x="142" y="14" width="70" height="8" fill="#1c1c1c" />
    <text
      x="0"
      y="47"
      fill="#111111"
      fontFamily="Arial, Helvetica, sans-serif"
      fontWeight="900"
      fontSize="23"
      textLength="212"
      lengthAdjust="spacingAndGlyphs"
    >
      NACIONAL
    </text>
  </svg>
);

/**
 * Clean pure B&W Policía Nacional A4 Cover Page (no "INSTRUCCIONES" block, no BIC pen, no penalty formula):
 * matches the exact exported PDF Page 1 layout 1-to-1 for both preview and direct A4 printing.
 */
export const OfficialSimulacroCoverSheet: React.FC<OfficialSimulacroCoverSheetProps> = ({
  examCode,
  modelo,
  compactPreview = false,
  className = '',
}) => {
  return (
    <div
      data-testid="official-a4-cover-sheet"
      className={`official-a4-cover-page bg-white text-black flex flex-col justify-between box-border ${className}`}
    >
      {/* Top 2-column official header */}
      <header className="flex items-start justify-between gap-3">
        {/* Left: Clean inline SVG POLICIA NACIONAL wordmark with official horizontal bars */}
        <div className="shrink-0">
          <PoliciaNacionalInlineWordmark compactPreview={compactPreview} />
        </div>

        {/* Right: 3-line bold italic serif DGP header */}
        <div
          className={`text-right font-serif-official font-bold italic leading-[1.32] text-black ${
            compactPreview ? 'text-[8.5px]' : 'text-[11.2pt]'
          }`}
        >
          <div>DIRECCIÓN GENERAL DE LA POLICÍA</div>
          <div>DIVISIÓN DE FORMACIÓN Y PERFECCIONAMIENTO</div>
          <div>UNIDAD DE PROCESOS SELECTIVOS</div>
        </div>
      </header>

      {/* Upper-middle block: Centered thin-black model square + Main Title + (44ª PROMOCIÓN) + Edupol sim-X */}
      <div
        className={`flex flex-col items-center text-center ${
          compactPreview ? 'mt-5' : 'mt-12'
        }`}
      >
        {/* Centered thin-black-bordered square model box ("A" or "B") */}
        <div
          data-testid="cover-model-box"
          className={`border border-black bg-white flex items-center justify-center ${
            compactPreview ? 'w-[56px] h-[56px] mb-5' : 'w-[78px] h-[78px] mb-9'
          }`}
        >
          <span
            className={`font-sans font-bold leading-none text-black ${
              compactPreview ? 'text-[40px]' : 'text-[58px]'
            }`}
          >
            {modelo}
          </span>
        </div>

        {/* Main 3-line uppercase bold serif title */}
        <h1
          className={`font-serif-official font-bold uppercase leading-[1.26] tracking-[0.01em] text-black m-0 ${
            compactPreview ? 'text-[14px]' : 'text-[19pt]'
          }`}
        >
          <span className="block">PROCESO SELECTIVO DE ACCESO A LA</span>
          <span className="block">ESCALA BÁSICA, CATEGORÍA DE POLICÍA,</span>
          <span className="block">DE LA POLICÍA NACIONAL</span>
        </h1>

        {/* Subtitle + explicit correlative simulacro identifier */}
        <div
          className={`font-serif-official font-bold text-black leading-[1.35] ${
            compactPreview ? 'mt-2.5 space-y-1' : 'mt-4 space-y-1.5'
          }`}
        >
          <div className={compactPreview ? 'text-[12px]' : 'text-[16.5pt]'}>
            (44ª PROMOCIÓN)
          </div>
          <div
            data-testid="cover-exam-code"
            className={`tracking-[0.02em] ${
              compactPreview ? 'text-[13px]' : 'text-[17.5pt]'
            }`}
          >
            {examCode}
          </div>
        </div>
      </div>

      {/* Clean official whitespace */}
      <div className="flex-1" />

      {/* Lower-third block: Shadowed CUESTIONARIO DE PREGUNTAS box + Italic serif candidate line + Footer */}
      <div className="flex flex-col items-center w-full">
        {/* Crisp rectangular CUESTIONARIO DE PREGUNTAS box with official bottom/right shadow */}
        <div
          className={`w-full bg-white border-[1.5px] border-black official-cuestionario-box text-center ${
            compactPreview ? 'max-w-[345px] py-2.5 px-4 mb-9' : 'max-w-[550px] py-4 px-6 mb-16'
          }`}
        >
          <span
            className={`font-serif-official font-bold uppercase tracking-[0.02em] text-black whitespace-nowrap ${
              compactPreview ? 'text-[13.5px]' : 'text-[18pt]'
            }`}
          >
            CUESTIONARIO DE PREGUNTAS
          </span>
        </div>

        {/* Candidate identification line (italic serif) */}
        <div
          className={`w-full font-serif-official italic text-black flex items-baseline gap-4 text-left ${
            compactPreview ? 'text-[8.8px] mb-9' : 'text-[11pt] mb-16'
          }`}
        >
          <div className="flex items-baseline gap-1 w-[34%]">
            <span className="shrink-0">D.N.I.:</span>
            <span className="flex-1 border-b border-black h-[10px]" />
          </div>
          <div className="flex items-baseline gap-1 flex-1">
            <span className="shrink-0">APELLIDOS Y NOMBRE:</span>
            <span className="flex-1 border-b border-black h-[10px]" />
          </div>
        </div>

        {/* Footer warning */}
        <footer className="text-center pb-1">
          <p
            className={`font-serif-official font-bold uppercase tracking-[0.015em] text-black m-0 ${
              compactPreview ? 'text-[11.5px]' : 'text-[15.5pt]'
            }`}
          >
            NO PASE LA PÁGINA HASTA QUE SE LE INDIQUE
          </p>
        </footer>
      </div>
    </div>
  );
};

interface PrintableSimulacroDocumentProps {
  pack: PaperSimulacroPack | null;
  questionPagesCount?: number;
}

/**
 * Portal-mounted print-only A4 document (`@media print`) containing:
 * 1. Official 44ª Promoción Cover Page (Page 1, forced page break after)
 * 2. Full numbered question booklet with discreet `Edupol sim-X` running header
 * 3. Printable Answer Key sheet stamped with `Edupol sim-X · Modelo X`
 */
export const PrintableSimulacroDocument: React.FC<PrintableSimulacroDocumentProps> = ({
  pack,
  questionPagesCount,
}) => {
  if (!pack || typeof document === 'undefined') return null;

  // Split answer key into up to 4 columns of 25 rows matching Hoja A9 Zona 1
  const columns: Array<typeof pack.questions> = [[], [], [], []];
  pack.questions.forEach((q, idx) => {
    const colIdx = Math.min(3, Math.floor(idx / 25));
    columns[colIdx].push(q);
  });

  return createPortal(
    <div
      className="printable-simulacro-root"
      data-testid="printable-simulacro-document"
      aria-hidden="true"
    >
      {/* PAGE 1: Official A4 Cover */}
      <OfficialSimulacroCoverSheet
        examCode={pack.examCode}
        modelo={pack.modelo}
        totalQuestions={pack.totalQuestions}
        questionPagesCount={questionPagesCount}
        className="printable-a4-cover-break"
      />

      {/* PAGES 2..N: Official Question Booklet */}
      <section className="printable-booklet-section bg-white text-black px-2">
        <div className="flex items-center justify-between border-b border-black pb-2 mb-4">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 border border-black inline-flex items-center justify-center font-sans font-bold text-sm text-black">
              {pack.modelo}
            </span>
            <span className="font-serif-official font-bold text-xs uppercase text-black">
              Cuestionario de Preguntas · Escala Básica · Policía Nacional
            </span>
          </div>
          <span className="font-serif-official font-bold text-xs text-black">
            {pack.examCode} · Modelo {pack.modelo}
          </span>
        </div>

        <ol className="space-y-3.5 list-none p-0 m-0">
          {pack.questions.map((q) => (
            <li
              key={`${q.id}_${q.number}`}
              className="printable-question-item text-[11pt] leading-[1.35] text-black font-sans"
            >
              <div className="font-normal text-black mb-1">
                <span className="font-semibold mr-1.5">{q.number}.</span>
                <FormattedQuestionText text={q.enunciado} />
              </div>
              <div className="pl-5 space-y-0.5 text-[10.5pt]">
                <div>
                  <span className="mr-1.5">a)</span>
                  <FormattedQuestionText text={q.opciones[0].texto} />
                </div>
                <div>
                  <span className="mr-1.5">b)</span>
                  <FormattedQuestionText text={q.opciones[1].texto} />
                </div>
                <div>
                  <span className="mr-1.5">c)</span>
                  <FormattedQuestionText text={q.opciones[2].texto} />
                </div>
              </div>
            </li>
          ))}
        </ol>

        <div className="mt-6 pt-2 border-t border-black flex items-center justify-between font-serif-official font-bold text-[10pt] text-black">
          <span>EXAMEN POLICÍA NACIONAL · {pack.examCode}</span>
          <span>FIN DEL EJERCICIO</span>
          <span>Modelo {pack.modelo}</span>
        </div>
      </section>

      {/* FINAL PAGE: Printable Answer Key stamped with Edupol sim-X */}
      <section className="printable-answer-key-page bg-white text-black px-2">
        <div className="flex items-center justify-between border-b-2 border-black pb-2.5 mb-5">
          <div>
            <div className="font-serif-official font-bold uppercase text-[15pt] text-black">
              PLANTILLA DE CORRECCIÓN
            </div>
            <div className="font-serif-official text-[10.5pt] text-black">
              Escala Básica · Policía Nacional · Zona 1 ({pack.totalQuestions} preguntas)
            </div>
          </div>
          <div className="text-right">
            <div className="font-serif-official font-bold text-[13pt] text-black">
              {pack.examCode}
            </div>
            <div className="font-sans font-bold text-[11pt] text-black">
              MODELO {pack.modelo}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-4">
          {columns.map((col, colIdx) => (
            <table
              key={colIdx}
              className="w-full border-collapse text-[9.5pt] font-mono-num text-black"
            >
              <thead>
                <tr className="border-b border-black">
                  <th className="py-1 text-left font-bold">Nº</th>
                  <th className="py-1 text-center font-bold">Resp.</th>
                </tr>
              </thead>
              <tbody>
                {col.map((q) => (
                  <tr key={q.number} className="border-b border-neutral-300">
                    <td className="py-0.5 text-left">{q.number}</td>
                    <td className="py-0.5 text-center font-bold">{q.correctLetter}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ))}
        </div>

        <div className="mt-6 pt-2 border-t border-black flex items-center justify-between font-serif-official text-[9.5pt] text-black">
          <span>{pack.examCode} · Modelo {pack.modelo}</span>
          <span>Hoja de respuestas · Comprobar coincidencia con portada</span>
        </div>
      </section>
    </div>,
    document.body
  );
};
