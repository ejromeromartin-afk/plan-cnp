import type { StudyQuestion } from '../types/study';
import { stripInlineFormatTags } from './questionInlineFormat';
import { getCorrectOptionIndex } from './studyQuestionV2';

/**
 * Pure subconcept extraction and conceptual-variety deduplication for CNP simulacros.
 *
 * Ensures a single simulacro never selects two questions testing the exact same
 * subconcept (e.g., two questions on "spear phishing", two on "art. 53 LO 4/2000",
 * or two on "habeas corpus"), while still allowing distinct subconcepts within the
 * same official topic (1..45).
 */

interface CanonicalSubconceptPattern {
  tag: string;
  pattern: RegExp;
  /** Optional exclusion tag: if already matched, do not also emit this broader tag. */
  skipIfMatched?: string[];
}

const CANONICAL_SUBCONCEPT_PATTERNS: CanonicalSubconceptPattern[] = [
  // Ciberdelincuencia & Informática (T38–T41)
  { tag: 'cyber:spear_phishing', pattern: /\bspear[\s-]*phishing\b/i },
  { tag: 'cyber:whaling', pattern: /\bwhaling\b/i },
  { tag: 'cyber:vishing', pattern: /\bvishing\b/i },
  { tag: 'cyber:smishing', pattern: /\bsmishing\b/i },
  { tag: 'cyber:pharming', pattern: /\bpharming\b/i },
  {
    tag: 'cyber:phishing',
    pattern: /\bphishing\b/i,
    skipIfMatched: ['cyber:spear_phishing', 'cyber:whaling', 'cyber:vishing', 'cyber:smishing'],
  },
  { tag: 'cyber:ransomware', pattern: /\bransomware\b/i },
  { tag: 'cyber:keylogger', pattern: /\bkeylogger\b/i },
  { tag: 'cyber:rootkit', pattern: /\brootkit\b/i },
  { tag: 'cyber:botnet', pattern: /\bbotnet\b/i },
  { tag: 'cyber:ddos', pattern: /\b(?:ddos|ataque\s+de\s+denegaci[oó]n\s+de\s+servicio\s+distribuido)\b/i },
  { tag: 'cyber:sql_injection', pattern: /\b(?:sql\s+injection|inyecci[oó]n\s+sql)\b/i },
  { tag: 'cyber:xss', pattern: /\b(?:cross[\s-]*site\s+scripting|\bxss\b)\b/i },
  { tag: 'cyber:mitm', pattern: /\b(?:man[\s-]+in[\s-]+the[\s-]+middle|\bmitm\b|hombre\s+en\s+el\s+medio)\b/i },
  { tag: 'cyber:zero_day', pattern: /\b(?:zero[\s-]*day|d[ií]a\s+cero)\b/i },
  { tag: 'cyber:ingenieria_social', pattern: /\bingenier[ií]a\s+social\b/i },
  { tag: 'cyber:spoofing', pattern: /\bspoofing\b/i },
  { tag: 'cyber:sniffing', pattern: /\bsniffing\b/i },
  { tag: 'cyber:typosquatting', pattern: /\btyposquatting\b/i },
  { tag: 'cyber:cryptojacking', pattern: /\bcryptojacking\b/i },
  { tag: 'cyber:bluejacking', pattern: /\bbluejacking\b/i },
  { tag: 'cyber:bluesnarfing', pattern: /\bbluesnarfing\b/i },
  { tag: 'cyber:troyano', pattern: /\b(?:troyano|caballo\s+de\s+troya)\b/i },
  { tag: 'cyber:gusano', pattern: /\bgusano\s+inform[aá]tico\b/i },
  { tag: 'cyber:spyware', pattern: /\bspyware\b/i },
  { tag: 'cyber:adware', pattern: /\badware\b/i },
  { tag: 'cyber:modelo_osi', pattern: /\bmodelo\s+osi\b/i },
  { tag: 'cyber:dhcp', pattern: /\bprotocolo\s+dhcp|\bdhcp\b/i },
  { tag: 'cyber:dns', pattern: /\b(?:sistema\s+de\s+nombres\s+de\s+dominio|\bdns\b)\b/i },
  { tag: 'cyber:firewall', pattern: /\b(?:firewall|cortafuegos)\b/i },
  { tag: 'cyber:vpn', pattern: /\b(?:red\s+privada\s+virtual|\bvpn\b)\b/i },
  { tag: 'cyber:tor_darkweb', pattern: /\b(?:red\s+tor|dark\s*web|deep\s*web)\b/i },

  // Armas & Balística (T42)
  { tag: 'armas:anima_rayada', pattern: /\b[aá]nima\s+rayada\b/i },
  { tag: 'armas:anima_lisa', pattern: /\b[aá]nima\s+lisa\b/i },
  { tag: 'armas:cartucho_semimetalico', pattern: /\bcartucho\s+semimet[aá]lico\b/i },
  { tag: 'armas:balistica_interior', pattern: /\bbal[ií]stica\s+interior\b/i },
  { tag: 'armas:balistica_exterior', pattern: /\bbal[ií]stica\s+exterior\b/i },
  { tag: 'armas:balistica_efectos', pattern: /\bbal[ií]stica\s+de\s+efectos\b/i },
  { tag: 'armas:guia_pertenencia', pattern: /\bgu[ií]a\s+de\s+pertenencia\b/i },
  { tag: 'armas:revista_armas', pattern: /\brevista\s+de\s+armas\b/i },
  { tag: 'armas:licencia_b', pattern: /\blicencia\s+(?:de\s+armas\s+)?(?:tipo\s+)?b\b/i },
  { tag: 'armas:licencia_d', pattern: /\blicencia\s+(?:de\s+armas\s+)?(?:tipo\s+)?d\b/i },
  { tag: 'armas:licencia_e', pattern: /\blicencia\s+(?:de\s+armas\s+)?(?:tipo\s+)?e\b/i },
  { tag: 'armas:licencia_f', pattern: /\blicencia\s+(?:de\s+armas\s+)?(?:tipo\s+)?f\b/i },

  // Instituciones jurídicas & policiales (T1–T26)
  { tag: 'jur:habeas_corpus', pattern: /\bhabeas\s+corpus\b/i },
  { tag: 'jur:detencion_preventiva', pattern: /\bdetenci[oó]n\s+preventiva\b/i },
  { tag: 'jur:estado_alarma', pattern: /\bestado\s+de\s+alarma\b/i },
  { tag: 'jur:estado_excepcion', pattern: /\bestado\s+de\s+excepci[oó]n\b/i },
  { tag: 'jur:estado_sitio', pattern: /\bestado\s+de\s+sitio\b/i },
  { tag: 'jur:recurso_amparo', pattern: /\brecurso\s+de\s+amparo\b/i },
  { tag: 'jur:recurso_inconstitucionalidad', pattern: /\brecurso\s+de\s+inconstitucionalidad\b/i },
  { tag: 'jur:cuestion_inconstitucionalidad', pattern: /\bcuesti[oó]n\s+de\s+inconstitucionalidad\b/i },
  { tag: 'jur:silencio_administrativo', pattern: /\bsilencio\s+administrativo\b/i },
  { tag: 'jur:nulidad_pleno_derecho', pattern: /\bnul(?:o|idad)\s+de\s+pleno\s+derecho\b/i },
  { tag: 'jur:citco', pattern: /\bcitco\b/i },
  { tag: 'jur:cnpic', pattern: /\bcnpic\b/i },
  { tag: 'jur:tribunal_instancia', pattern: /\btribunal(?:es)?\s+de\s+instancia\b/i },
  { tag: 'jur:violencia_vicaria', pattern: /\bviolencia\s+vicaria\b/i },
  { tag: 'jur:orden_proteccion', pattern: /\borden\s+de\s+protecci[oó]n\b/i },
  { tag: 'jur:derecho_asilo', pattern: /\bderecho\s+de\s+asilo\b/i },
  { tag: 'jur:proteccion_subsidiaria', pattern: /\bprotecci[oó]n\s+subsidiaria\b/i },
  { tag: 'jur:expulsion_preferente', pattern: /\bprocedimiento\s+preferente\s+de\s+expulsi[oó]n|\bexpulsi[oó]n\s+preferente\b/i },
  { tag: 'jur:legitima_defensa', pattern: /\bleg[ií]tima\s+defensa\b/i },
  { tag: 'jur:estado_necesidad', pattern: /\bestado\s+de\s+necesidad\b/i },
  { tag: 'jur:miedo_insuperable', pattern: /\bmiedo\s+insuperable\b/i },
  { tag: 'jur:delito_continuado', pattern: /\bdelito\s+continuado\b/i },
  { tag: 'jur:prescripcion_delito', pattern: /\bprescripci[oó]n\s+del?\s+delito\b/i },
  { tag: 'jur:dpd', pattern: /\bdelegado\s+de\s+protecci[oó]n\s+de\s+datos\b/i },

  // Ciencias sociales, drogas, ortografía y seguridad vial (T27–T45)
  { tag: 'soc:etnocentrismo', pattern: /\betnocentrismo\b/i },
  { tag: 'soc:relativismo_cultural', pattern: /\brelativismo\s+cultural\b/i },
  { tag: 'soc:xenofobia', pattern: /\bxenofobia\b/i },
  { tag: 'soc:aporofobia', pattern: /\baporofobia\b/i },
  { tag: 'soc:piramide_poblacion', pattern: /\bpir[aá]mide\s+de\s+poblaci[oó]n\b/i },
  { tag: 'soc:efecto_invernadero', pattern: /\befecto\s+invernadero\b/i },
  { tag: 'soc:agenda_2030', pattern: /\bagenda\s+2030\b/i },
  { tag: 'soc:sindrome_abstinencia', pattern: /\bs[ií]ndrome\s+de\s+abstinencia\b/i },
  { tag: 'soc:tolerancia_cruzada', pattern: /\btolerancia\s+cruzada\b/i },
  { tag: 'vial:aquaplaning', pattern: /\baquaplaning\b/i },
  { tag: 'vial:efecto_tunel', pattern: /\befecto\s+t[uú]nel\b/i },
  { tag: 'vial:distancia_detencion', pattern: /\bdistancia\s+de\s+detenci[oó]n\b/i },
  { tag: 'len:tilde_diacritica', pattern: /\btilde\s+diacr[ií]tica\b/i },
];

const LAW_PATTERN_SOURCE =
  '(?:ce|constituci[oó]n(?:\\s+espa[ñn]ola)?|cp|c[oó]digo\\s+penal|cc|c[oó]digo\\s+civil|lecrim|rgc|reglamento\\s+general\\s+de\\s+circulaci[oó]n|lo\\s*\\d+\\/\\d{4}|ley\\s+org[aá]nica\\s*\\d+\\/\\d{4}|ley\\s*\\d+\\/\\d{4}|rd\\s*\\d+\\/\\d{4}|real\\s+decreto\\s*\\d+\\/\\d{4}|trebep|lopdgdd|rgpd)';

const ARTICLE_LAW_RE = new RegExp(
  `\\bart(?:[ií]culo|\\.)?\\s*(\\d{1,3}(?:\\.\\d{1,2})?)\\s*(?:de\\s+la\\s+|del\\s+|de\\s+|,\\s*)?(${LAW_PATTERN_SOURCE})\\b`,
  'gi'
);

const LAW_ARTICLE_RE = new RegExp(
  `\\b(${LAW_PATTERN_SOURCE})\\b\\s*(?:,|\\s|-|·)?\\s*art(?:[ií]culo|\\.)?\\s*(\\d{1,3}(?:\\.\\d{1,2})?)\\b`,
  'gi'
);

function normalizeLawCode(rawLaw: string): string {
  const s = rawLaw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  if (s === 'ce' || s.startsWith('constitucion')) return 'ce';
  if (s === 'cp' || s === 'codigo penal') return 'cp';
  if (s === 'cc' || s === 'codigo civil') return 'cc';
  if (s === 'lecrim') return 'lecrim';
  if (s === 'rgc' || s.includes('circulacion')) return 'rgc';
  if (s === 'trebep') return 'trebep';
  if (s === 'lopdgdd') return 'lopdgdd';
  if (s === 'rgpd') return 'rgpd';
  const loMatch = s.match(/(?:ley organica|lo)\s*(\d+\/\d{4})/);
  if (loMatch) return `lo_${loMatch[1].replace('/', '_')}`;
  const rdMatch = s.match(/(?:real decreto|rd)\s*(\d+\/\d{4})/);
  if (rdMatch) return `rd_${rdMatch[1].replace('/', '_')}`;
  const leyMatch = s.match(/ley\s*(\d+\/\d{4})/);
  if (leyMatch) return `ley_${leyMatch[1].replace('/', '_')}`;
  return s.replace(/[^a-z0-9]+/g, '_');
}

const DOMAIN_STOPWORDS = new Set<string>([
  'segun',
  'senale',
  'indique',
  'marque',
  'correcta',
  'incorrecta',
  'correcto',
  'incorrecto',
  'opcion',
  'opciones',
  'respuesta',
  'respuestas',
  'siguiente',
  'siguientes',
  'articulo',
  'articulos',
  'organica',
  'organico',
  'decreto',
  'reglamento',
  'general',
  'respecto',
  'sobre',
  'entre',
  'donde',
  'cuando',
  'cuales',
  'quien',
  'quienes',
  'espanola',
  'espanol',
  'espana',
  'policia',
  'nacional',
  'cuerpo',
  'cuerpos',
  'fuerzas',
  'seguridad',
  'estado',
  'publica',
  'publico',
  'administracion',
  'pregunta',
  'oficial',
  'prueba',
  'numero',
  'supuesto',
  'variante',
  'normativa',
  'policial',
  'conformidad',
  'establecido',
  'establece',
  'regula',
  'define',
  'denomina',
  'conoce',
  'trata',
  'corresponde',
  'refiere',
  'materia',
  'ambito',
  'vigente',
  'casos',
  'puede',
  'pueden',
  'podra',
  'podran',
  'debera',
  'deberan',
  'siempre',
  'nunca',
  'todas',
  'todos',
  'ninguna',
  'ninguno',
  'ambas',
  'ambos',
  'anteriores',
  'calibre',
  'armas',
  'balistica',
  'distractor',
  'alternativa',
  'falsa',
  'verdadera',
  'cierto',
  'cierta',
  'texto',
  'extenso',
  'ocupa',
  'varias',
  'lineas',
  'dentro',
  'desde',
  'hasta',
  'contra',
  'durante',
  'mediante',
  'cualquier',
  'alguno',
  'alguna',
  'algunos',
  'algunas',
  'mismo',
  'misma',
  'otros',
  'otras',
  'tanto',
  'siendo',
  'forma',
  'parte',
  'aplica',
  'aplicable',
  'apartado',
  'apartados',
  'titulo',
  'capitulo',
  'seccion',
  'disposicion',
  'dispuesto',
  'previsto',
  'prevista',
  'previstos',
  'previstas',
  'recogido',
  'recogida',
  'contemplado',
  'contemplada',
  'senala',
  'indica',
  'afirma',
  'establecen',
  'regulan',
  'determina',
  'requiere',
  'criterio',
  'temario',
]);

function getFocusText(q: StudyQuestion): string {
  let correctText = '';
  try {
    const idx = getCorrectOptionIndex(q.opciones);
    correctText = stripInlineFormatTags(q.opciones[idx]?.texto || '');
  } catch {
    correctText = '';
  }
  return `${stripInlineFormatTags(q.enunciado || '')} ${correctText}`.trim();
}

function getLegalRefSourceText(q: StudyQuestion): string {
  let explicitRef = typeof q.ref === 'string' ? q.ref.trim() : '';
  if (!explicitRef && typeof q.retroalimentacion === 'string') {
    const sepIdx = q.retroalimentacion.indexOf(' · ');
    if (sepIdx > 0 && sepIdx <= 120) {
      explicitRef = q.retroalimentacion.slice(0, sepIdx).trim();
    }
  }
  const parts = [getFocusText(q), explicitRef].filter(Boolean);
  return parts.join(' ');
}

function extractArticleLawTagsFromText(
  sourceText: string,
  matched: Set<string>,
  tags: string[]
): void {
  const addTag = (lawRaw: string, artRaw: string) => {
    const lawCode = normalizeLawCode(lawRaw);
    const baseArt = artRaw.split('.')[0];
    const tag = `law:${lawCode}:art_${baseArt}`;
    if (!matched.has(tag)) {
      matched.add(tag);
      tags.push(tag);
    }
  };

  ARTICLE_LAW_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ARTICLE_LAW_RE.exec(sourceText)) !== null) {
    addTag(m[2], m[1]);
  }

  LAW_ARTICLE_RE.lastIndex = 0;
  while ((m = LAW_ARTICLE_RE.exec(sourceText)) !== null) {
    addTag(m[1], m[2]);
  }
}

/**
 * Extracts canonical subconcept tags (domain terms + exact law+article citations
 * from stem, correct answer, `ref`, and `retroalimentacion`).
 */
export function extractCanonicalSubconcepts(q: StudyQuestion): string[] {
  const focus = getFocusText(q);
  const tags: string[] = [];
  const matched = new Set<string>();

  for (const entry of CANONICAL_SUBCONCEPT_PATTERNS) {
    if (entry.skipIfMatched && entry.skipIfMatched.some((t) => matched.has(t))) {
      continue;
    }
    if (entry.pattern.test(focus)) {
      matched.add(entry.tag);
      tags.push(entry.tag);
    }
  }

  const legalSource = getLegalRefSourceText(q);
  extractArticleLawTagsFromText(legalSource, matched, tags);

  return tags;
}

/**
 * Extracts normalized high-signal domain tokens (length >= 5, excluding boilerplate)
 * for conceptual overlap checks on `enunciado + correct answer`.
 */
export function extractDomainTokens(q: StudyQuestion): Set<string> {
  const focus = getFocusText(q)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ');

  const tokens = new Set<string>();
  for (const word of focus.split(/\s+/)) {
    if (word.length < 5) continue;
    if (/^\d+$/.test(word)) continue;
    if (DOMAIN_STOPWORDS.has(word)) continue;
    tokens.add(word);
  }
  return tokens;
}

export interface SubconceptTracker {
  usedCanonicalTags: Set<string>;
  selectedByTopic: Map<number, Array<{ id: string; tokens: Set<string> }>>;
  allSelectedTokens: Array<{ id: string; tema: number | null; tokens: Set<string> }>;
}

export function createSubconceptTracker(initialQuestions: readonly StudyQuestion[] = []): SubconceptTracker {
  const tracker: SubconceptTracker = {
    usedCanonicalTags: new Set<string>(),
    selectedByTopic: new Map<number, Array<{ id: string; tokens: Set<string> }>>(),
    allSelectedTokens: [],
  };
  for (const q of initialQuestions) {
    registerSelectedSubconcept(tracker, q);
  }
  return tracker;
}

export function registerSelectedSubconcept(tracker: SubconceptTracker, q: StudyQuestion): void {
  const tags = extractCanonicalSubconcepts(q);
  for (const tag of tags) {
    tracker.usedCanonicalTags.add(tag);
  }
  const tokens = extractDomainTokens(q);
  if (tokens.size >= 2) {
    tracker.allSelectedTokens.push({ id: q.id, tema: q.tema, tokens });
  }
  if (typeof q.tema === 'number') {
    const list = tracker.selectedByTopic.get(q.tema);
    if (list) list.push({ id: q.id, tokens });
    else tracker.selectedByTopic.set(q.tema, [{ id: q.id, tokens }]);
  }
}

/**
 * Returns true if `candidate` evaluates the same subconcept or legal article as any
 * already-selected question in `tracker`, or has high lexical similarity in
 * `enunciado + correct answer`.
 */
export function hasSubconceptConflict(
  candidate: StudyQuestion,
  tracker: SubconceptTracker
): boolean {
  const tags = extractCanonicalSubconcepts(candidate);
  for (const tag of tags) {
    if (tracker.usedCanonicalTags.has(tag)) {
      return true;
    }
  }

  const candTokens = extractDomainTokens(candidate);
  if (candTokens.size < 2) return false;

  if (typeof candidate.tema === 'number') {
    const siblings = tracker.selectedByTopic.get(candidate.tema);
    if (siblings && siblings.length > 0) {
      for (const sib of siblings) {
        if (sib.tokens.size < 2) continue;
        let shared = 0;
        for (const tok of candTokens) {
          if (sib.tokens.has(tok)) shared += 1;
        }
        if (shared < 2) continue;
        const union = candTokens.size + sib.tokens.size - shared;
        const jaccard = union > 0 ? shared / union : 0;
        if ((shared >= 2 && jaccard >= 0.45) || (shared >= 3 && jaccard >= 0.35)) {
          return true;
        }
      }
    }
  }

  // Cross-topic guard for strongly overlapping stem + correct answer pairs
  if (candTokens.size >= 4) {
    for (const prev of tracker.allSelectedTokens) {
      if (prev.tema === candidate.tema) continue;
      if (prev.tokens.size < 4) continue;
      let shared = 0;
      for (const tok of candTokens) {
        if (prev.tokens.has(tok)) shared += 1;
      }
      if (shared < 4) continue;
      const union = candTokens.size + prev.tokens.size - shared;
      const jaccard = union > 0 ? shared / union : 0;
      const minSize = Math.min(candTokens.size, prev.tokens.size);
      const overlapCoeff = minSize > 0 ? shared / minSize : 0;
      if (jaccard >= 0.55 || overlapCoeff >= 0.75) {
        return true;
      }
    }
  }

  return false;
}
