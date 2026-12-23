import {
  extractExactTopicNumber,
  extractExplicitTopicTagFromText,
  getCanonicalTopicName,
  UNCLASSIFIED_TOPIC_NAME,
  UNCLASSIFIED_TOPIC_NUMBER,
} from '../data/studyData.ts';
import {
  CURRENT_TOPIC_AUDIT_VERSION,
  type StudyQuestion,
  type StudyQuestionBlock,
} from '../types/study.ts';
import {
  normalizeMatchText,
  resolveQuestionTopicNumber,
} from './studyQuestionV2.ts';

interface TopicRule {
  pattern: RegExp;
  weight: number;
  label: string;
}

/**
 * High-precision deterministic signal dictionary for all 45 official Policía Nacional
 * (Escala Básica 2026) syllabus topics.
 *
 * Design principles:
 * - Strictly analyzes question content (`enunciado`, `opciones`, `retroalimentacion`, `ref`),
 *   NEVER trusting noisy PDF filenames like "SIM 10 - ACPOL EB.pdf" which mix all 45 topics.
 * - Enforces Priority 2 deterministic disambiguation rules for classic high-overlap pairs:
 *   * LO 4/2015 (T14) vs Ley 4/2015 (T22)
 *   * LO 7/2021 / LO 3/2018 / RGPD (T26) vs Ley 7/2021 Cambio Climático / Agenda 2030 / ODS (T35)
 *   * RD 207/2024 Min. Interior/SES/CITCO/DGCE/DGRIE (T7) vs Orden INT/859/2023, LO 9/2015, LO 4/2010 (T8) vs LO 2/1986 (T9)
 *   * LO 4/2000 entrada/residencia, RD 240/2007, RD 1155/2024 (T10) vs sanciones/expulsión/CIE arts. 50-66 (T11) vs Asilo Ley 12/2009, RD 865/2001, RD 1325/2003, RD 220/2022 (T12)
 *   * Ley 5/2014 (T13) vs Ley 8/2011, RD 704/2011, RDL 12/2018 (T15)
 *   * Código Penal: T16 (arts. 1-137), T17 (arts. 138-194), T18 (arts. 234-304), T19 (orden público & Admón. Pública), T20 (arts. 197-201, 264, 588 LECrim)
 *   * LECrim, Ministerio Fiscal, LO 6/1984, Tribunal del Jurado, LO 1/2025 (T21)
 *   * LO 1/2004, LO 3/2007, Ley 4/2023, Ley 39/2006 (T23)
 *   * Ley 31/1995 conceptos básicos (T24) vs Marco normativo PRL, RD 39/1997, RD 67/2010, RD 2/2006 (T25; NEVER T8)
 *   * Seguridad Vial: T43 (arts. 67-70, V-1, carril de emergencia), T44 (activa/pasiva, ABS/ESP/ADAS, tiempo de reacción), T45 (PRL vial, alcoholemia, mantenimiento preventivo, in itinere)
 */
const TOPIC_RULES: Record<number, TopicRule[]> = {
  1: [
    { pattern: /\bcodigo\s+civil\b|\bcc\b(?=\s*(?:art|disp|establece|regula))/, weight: 8, label: 'Código Civil' },
    { pattern: /\bvecindad\s+civil\b/, weight: 12, label: 'Vecindad civil' },
    { pattern: /\bnacionalidad\s+espanola\b|\bcarta\s+de\s+naturaleza\b|\bposesion\s+de\s+estado\b|\bdomicilio\s+civil\b/, weight: 10, label: 'Nacionalidad / domicilio' },
    { pattern: /\bausencia\s+legal\b|\bdeclaracion\s+de\s+fallecimiento\b|\bdefensor\s+del\s+desaparecido\b/, weight: 12, label: 'Ausencia legal / fallecimiento' },
    { pattern: /\bpremoriencia\b|\bconmoriencia\b|\bmuerte\s+simultanea\b|\bsucederse\s+entre\s+si\b/, weight: 12, label: 'Premoriencia / conmoriencia' },
    { pattern: /\bpersonalidad\s+juridica\b|\bcapacidad\s+(?:juridica|de\s+obrar)\b|\baptitud\s+para\s+ser\s+titular\s+de\s+derechos\s+y\s+obligaciones\b|\bnasciturus\b|\bemancipacion\b|\bmayoria\s+de\s+edad\b|\bpersona\s+juridica\b/, weight: 10, label: 'Persona física y jurídica' },
    { pattern: /\bfuentes\s+del\s+(?:derecho|ordenamiento)\b|\bvacatio\s+legis\b|\bcostumbre\b.*\bprincipios\s+generales\b|\bfraude\s+de\s+ley\b|\babuso\s+del\s+derecho\b|\bequidad\b.*\bjurisprudencia\b/, weight: 9, label: 'Fuentes del Derecho' },
    { pattern: /\badoptado\b.*\b(?:vecindad|nacionalidad)\b|\b(?:vecindad|nacionalidad)\b.*\badoptado\b/, weight: 11, label: 'Adopción y vecindad/nacionalidad' },
  ],
  2: [
    { pattern: /\btitulo\s+(?:preliminar|i|primero)\s+de\s+la\s+constitucion\b/, weight: 12, label: 'CE T. Preliminar / T. I' },
    { pattern: /\bconstitucion\s+espanola\b.*\b(?:derechos\s+fundamentales|libertades\s+publicas|seccion\s+1|art\.?\s*(?:[1-9]|[1-4]\d|5[0-5])\b)/, weight: 9, label: 'CE arts. 1-55' },
    { pattern: /\bdefensor\s+del\s+pueblo\b|\blo\s*3\/1981\b/, weight: 10, label: 'Defensor del Pueblo' },
    { pattern: /\bestado\s+de\s+(?:alarma|excepcion|sitio)\b|\blo\s*4\/1981\b|\bsuspension\s+(?:de\s+los\s+derechos|individual\s+de\s+derechos)\b/, weight: 11, label: 'Estados excepcionales / suspensión derechos' },
    { pattern: /\brecurso\s+de\s+amparo\b|\binviolabilidad\s+del\s+domicilio\b|\bsecreto\s+de\s+las\s+comunicaciones\b|\bderecho\s+de\s+(?:reunion|manifestacion|asociacion|huelga|peticion)\b|\blibertad\s+ideologica\b|\btutela\s+judicial\s+efectiva\b/, weight: 8, label: 'Derechos fundamentales CE' },
    { pattern: /\bvalores\s+superiores\s+del\s+ordenamiento\b|\bmonarquia\s+parlamentaria\b|\bcastellano\s+es\s+la\s+lengua\b|\bbandera\s+de\s+espana\b/, weight: 10, label: 'Título Preliminar CE' },
  ],
  3: [
    { pattern: /\btitulo\s+(?:ii|iii|iv|v|vi|vii|viii|ix|x)\s+de\s+la\s+constitucion\b/, weight: 12, label: 'CE Títulos II-X' },
    { pattern: /\b(?:la\s+corona|el\s+rey|regencia|refrendo|principe\s+de\s+asturias|sucesion\s+en\s+el\s+trono)\b/, weight: 10, label: 'La Corona' },
    { pattern: /\bcortes\s+generales\b|\bcongreso\s+de\s+los\s+diputados\b|\bsenado\b|\bdiputacion\s+permanente\b|\biniciativa\s+legislativa\s+popular\b|\bdecreto[\s-]ley\b|\bdecreto\s+legislativo\b/, weight: 10, label: 'Cortes Generales / leyes' },
    { pattern: /\bmocion\s+de\s+censura\b|\bcuestion\s+de\s+confianza\b|\bdisolucion\s+de\s+las\s+camaras\b|\binvestidura\b/, weight: 11, label: 'Relaciones Gobierno-Cortes' },
    { pattern: /\btribunal\s+constitucional\b|\blo\s*2\/1979\b|\brecurso\s+de\s+inconstitucionalidad\b|\bcuestion\s+de\s+inconstitucionalidad\b/, weight: 11, label: 'Tribunal Constitucional' },
    { pattern: /\bconsejo\s+general\s+del\s+poder\s+judicial\b|\bcgpj\b|\breforma\s+constitucional\b|\bprocedimiento\s+agravado\b/, weight: 10, label: 'Poder Judicial / Reforma CE' },
    { pattern: /\bcomunidades\s+autonomas\b.*\b(?:estatuto\s+de\s+autonomia|art\.?\s*14[89]|art\.?\s*155)\b/, weight: 10, label: 'Organización territorial CE' },
  ],
  4: [
    { pattern: /\bunion\s+europea\b|\btue\b|\btfue\b|\btratado\s+de\s+(?:lisboa|maastricht|roma|amsterdam|niza)\b/, weight: 10, label: 'Unión Europea / Tratados' },
    { pattern: /\bparlamento\s+europeo\b|\bconsejo\s+europeo\b|\bcomision\s+europea\b|\btribunal\s+de\s+justicia\s+de\s+la\s+union\b|\btjue\b|\bbanco\s+central\s+europeo\b|\bdefensor\s+del\s+pueblo\s+europeo\b/, weight: 11, label: 'Instituciones UE' },
    { pattern: /\bespacio\s+schengen\b|\bacuerdo\s+de\s+schengen\b|\bsis\s*ii\b|\beuropol\b|\beurojust\b|\bfrontex\b|\bcepol\b/, weight: 10, label: 'Schengen / Agencias UE' },
    { pattern: /\breglamento\s+comunitario\b|\bdirectiva\s+(?:europea|comunitaria)\b|\bderecho\s+originario\b|\bderecho\s+derivado\b/, weight: 9, label: 'Fuentes Derecho UE' },
  ],
  5: [
    { pattern: /\bley\s*40\/2015\b|\blf?rjsp\b|\bley\s*39\/2015\b|\blpac(?:ap)?\b/, weight: 12, label: 'Ley 40/2015 / Ley 39/2015' },
    { pattern: /\badministracion\s+general\s+del\s+estado\b|\b(?:organo|organos)\s+(?:superior|superiores|directivo|directivos)\b/, weight: 11, label: 'AGE / Órganos superiores y directivos' },
    { pattern: /\b(?:subsecretario|secretario\s+general\s+tecnico|director\s+general|subdirector\s+general|delegado\s+del\s+gobierno|subdelegado\s+del\s+gobierno|director\s+insular)\b/, weight: 9, label: 'Cargos AGE' },
    { pattern: /\b(?:vicepresidencias?\s+y\s+los\s+ministerios|ley\s*50\/1997|ley\s+del\s+gobierno|consejo\s+de\s+ministros|comision\s+general\s+de\s+secretarios\s+de\s+estado)\b/, weight: 9, label: 'Gobierno / Ministerios / AGE' },
    { pattern: /\bsilencio\s+administrativo\b|\brecurso\s+de\s+(?:alzada|reposicion|revision)\b|\bacto\s+administrativo\b|\bprocedimiento\s+administrativo\s+comun\b|\borganismos\s+publicos\b|\bavocacion\b|\bencomienda\s+de\s+gestion\b/, weight: 10, label: 'Procedimiento administrativo' },
  ],
  6: [
    { pattern: /\btrebep\b|\bestatuto\s+basico\s+del\s+empleado\s+publico\b|\brdl?\s*5\/2015\b|\breal\s+decreto\s+legislativo\s+5\/2015\b/, weight: 16, label: 'TREBEP RDL 5/2015' },
    { pattern: /\bfuncionario(?:s)?\s+(?:de\s+carrera|interino|interinos)\b|\bpersonal\s+(?:laboral|eventual|directivo\s+profesional)\b/, weight: 11, label: 'Clases de empleados públicos' },
    { pattern: /\bsituaciones\s+administrativas\b|\bservicios\s+especiales\b|\bexcedencia\s+(?:voluntaria|por\s+agrupacion|por\s+cuidado)\b|\bexpectativa\s+de\s+destino\b|\btrieni[oa]s?\b|\bcarrera\s+horizontal\b|\bgrupo\s+[abc][12]?\b/, weight: 9, label: 'Situaciones / carrera funcionarial' },
    { pattern: /\bempleo\s+publico\b|\bprocedimientos\s+de\s+seleccion\b.*\b(?:personal|funcionario|oposicion|concurso)\b|\boferta\s+de\s+empleo\s+publico\b/, weight: 9, label: 'Acceso empleo público' },
  ],
  7: [
    { pattern: /\brd\s*207\/2024\b|\breal\s+decreto\s+207\/2024\b|\brd\s*734\/2020\b/, weight: 14, label: 'RD 207/2024 Ministerio Interior' },
    { pattern: /\bministerio\s+del\s+interior\b|\bsecretaria\s+de\s+estado\s+de\s+seguridad\b|\bsubsecretaria\s+del\s+interior\b/, weight: 11, label: 'Ministerio del Interior / SES' },
    { pattern: /\bcitco\b|\bdgce\b|\bdgrie\b|\bcentro\s+de\s+inteligencia\s+contra\s+el\s+terrorismo\b|\bdireccion\s+general\s+de\s+(?:relaciones\s+internacionales\s+y\s+extranjeria|trafico|proteccion\s+civil|apoyo\s+a\s+victimas|coordinacion\s+y\s+estudios)\b|\bsecretaria\s+general\s+de\s+instituciones\s+penitenciarias\b/, weight: 12, label: 'Órganos del Ministerio del Interior (SES/CITCO/DGCE/DGRIE)' },
  ],
  8: [
    { pattern: /\blo\s*9\/2015\b|\bley\s+organica\s+9\/2015\b|\blo\s*4\/2010\b|\bley\s+organica\s+4\/2010\b|\borden\s+int\/859\/2023\b/, weight: 14, label: 'Orden INT/859/2023 / LO 9/2015 / LO 4/2010' },
    { pattern: /\bdireccion\s+general\s+de\s+la\s+policia\b|\bregimen\s+disciplinario\s+del\s+cuerpo\s+nacional\s+de\s+policia\b|\bregimen\s+de\s+personal\s+de\s+la\s+policia\s+nacional\b|\bpolicia\s+nacional\b.*\bexpediente\s+disciplinario\b|\bexpediente\s+disciplinario\b.*\bpolicia\s+nacional\b/, weight: 12, label: 'DGP / Personal / Disciplinario PN' },
    { pattern: /\bcomisaria\s+general\s+de\b|\bdivision\s+de\s+(?:formacion|personal|cooperacion|documentacion|operaciones)\b|\bjefatura\s+superior\s+de\s+policia\b|\bconsejo\s+de\s+policia\b|\bsegunda\s+actividad\b|\bescala\s+(?:superior|ejecutiva|de\s+subinspeccion|basica)\b|\bdirector\s+adjunto\s+operativo\b|\bgeo\b.*\bpolicia\b/, weight: 10, label: 'Estructura DGP / Escalas PN' },
  ],
  9: [
    { pattern: /\blo\s*2\/1986\b|\bley\s+organica\s+2\/1986\b|\blofcs\b|\bfuerzas\s+y\s+cuerpos\s+de\s+seguridad\b/, weight: 14, label: 'LO 2/1986 LOFCS' },
    { pattern: /\bprincipios\s+basicos\s+de\s+actuacion\b|\bcongruencia,?\s+oportunidad\s+y\s+proporcionalidad\b|\bjunta\s+local\s+de\s+seguridad\b|\bconsejo\s+de\s+politica\s+de\s+seguridad\b|\bguardia\s+civil\b.*\b(?:competencias|funciones|lo\s*2\/1986|fcs)\b|\bpolicia\s+autonomica\b|\bpolicias?\s+locales?\b.*\b(?:funciones|competencias)\b/, weight: 11, label: 'LOFCS / Principios / GC / Policías Autonómicas y Locales' },
  ],
  10: [
    { pattern: /\brd\s*240\/2007\b|\breal\s+decreto\s+240\/2007\b|\bcertificado\s+de\s+registro\s+de\s+ciudadano\s+de\s+la\s+union\b|\btarjeta\s+de\s+residencia\s+(?:de\s+familiar|permanente)\b|\bciudadanos?\s+de\s+la\s+(?:union|ue)\b.*\b(?:residencia|circulacion|familiar|pareja|tarjeta|certificado)\b|\bparejas?\s+de\s+hecho\s+de\s+ciudadanos\s+de\s+la\s+ue\b/, weight: 13, label: 'RD 240/2007 Ciudadanos UE' },
    { pattern: /\brd\s*1155\/2024\b|\brd\s*557\/2011\b|\blo\s*4\/2000\b|\bloex\b|\bley\s+organica\s+4\/2000\b|\bextranjeria\b/, weight: 8, label: 'LO 4/2000 / RD 1155/2024 Extranjería' },
    { pattern: /\bestancia\s+(?:de\s+corta\s+duracion|en\s+espana)\b|\bresidencia\s+(?:temporal|de\s+larga\s+duracion|no\s+lucrativa|permanente\s+en\s+espana)\b|\breagrupacion\s+familiar\b|\barraigo\s+(?:social|laboral|familiar|socioformativo|sociolaboral|de\s+segunda\s+oportunidad)\b|\bvisado\s+de\s+(?:transito|estancia|residencia)\b|\bautorizacion\s+de\s+(?:residencia|trabajo)\b|\btarjeta\s+de\s+identidad\s+de\s+extranjero\b|\bextranjero\s+indocumentado\b|\bmenores?\s+extranjeros?\s+no\s+acompanados\b|\bmena\b|\brepatriacion\s+de\s+(?:un\s+)?menor\b/, weight: 11, label: 'Extranjería I (entrada/estancia/residencia/trabajo)' },
    { pattern: /\bart(?:iculo|\.)\s*(?:[1-9]|[1-4]\d)\b.*\b(?:lo\s*4\/2000|loex|extranjeria|extranjeros)\b|\b(?:lo\s*4\/2000|loex|extranjeria)\b.*\bart(?:iculo|\.)\s*(?:[1-9]|[1-4]\d)\b/, weight: 12, label: 'LO 4/2000 arts. 1-49' },
  ],
  11: [
    { pattern: /\b(?:expulsion|procedimiento\s+(?:preferente|ordinario|simplificado))\b.*\b(?:extranjer|lo\s*4\/2000|loex|territorio\s+nacional|cumplimiento\s+voluntario|prohibicion\s+de\s+entrada)\b/, weight: 14, label: 'Expulsión / procedimiento sancionador extranjería' },
    { pattern: /\bcentro\s+de\s+internamiento\s+de\s+extranjeros\b|\bcie\b.*\b(?:internamiento|extranjer|60\s+dias|juez\s+de\s+instruccion)\b/, weight: 14, label: 'CIE Extranjería' },
    { pattern: /\binfraccion(?:es)?\s+(?:leves?|graves?|muy\s+graves?)\b.*\b(?:extranjer|lo\s*4\/2000|loex)\b|\b(?:extranjer|lo\s*4\/2000|loex)\b.*\b(?:infraccion|sancion|multa|expulsion|prescripcion|devolucion|retorno)\b/, weight: 14, label: 'Régimen sancionador extranjería' },
    { pattern: /\bart(?:iculo|\.)\s*(?:5[0-9]|6[0-6])\b.*\b(?:lo\s*4\/2000|loex|extranjeria|extranjeros)\b|\b(?:lo\s*4\/2000|loex|extranjeria)\b.*\bart(?:iculo|\.)\s*(?:5[0-9]|6[0-6])\b/, weight: 14, label: 'LO 4/2000 arts. 50-66' },
    { pattern: /\bplazo\s+de\s+cumplimiento\s+voluntario\b|\bprohibicion\s+de\s+entrada\b.*\b(?:anos|expulsion)\b|\borden\s+de\s+expulsion\b/, weight: 12, label: 'Plazo cumplimiento voluntario / expulsión' },
  ],
  12: [
    { pattern: /\bley\s*12\/2009\b|\brd\s*865\/2001\b|\breal\s+decreto\s+865\/2001\b|\brd\s*1325\/2003\b|\breal\s+decreto\s+1325\/2003\b|\brd\s*220\/2022\b|\breal\s+decreto\s+220\/2022\b/, weight: 15, label: 'Ley 12/2009 / RD 865/2001 / RD 1325/2003 / RD 220/2022' },
    { pattern: /\bproteccion\s+internacional\b|\bderecho\s+de\s+asilo\b|\bproteccion\s+subsidiaria\b|\bproteccion\s+temporal\b|\brefugiado\b|\boar\b|\boficina\s+de\s+asilo\s+y\s+refugio\b|\bciar\b|\bacnur\b|\bapatrida(?:s)?\b|\bestatuto\s+de\s+apatrida\b|\bprincipio\s+de\s+no\s+devolucion\b|\bnon[\s-]refoulement\b/, weight: 14, label: 'Asilo, protección subsidiaria, apátridas y protección temporal' },
  ],
  13: [
    { pattern: /\bley\s*5\/2014\b|\brd\s*2364\/1994\b|\bseguridad\s+privada\b|\bvigilante(?:s)?\s+de\s+seguridad\b|\bescolta\s+privado\b|\bdetective\s+privado\b|\bguarda\s+rural\b|\bjefe\s+de\s+seguridad\b|\bdirector\s+de\s+seguridad\b|\bcentral\s+receptora\s+de\s+alarmas\b/, weight: 14, label: 'Seguridad Privada Ley 5/2014' },
  ],
  14: [
    { pattern: /\blo\s*4\/2015\b|\bley\s+organica\s+4\/2015\b|\bproteccion\s+de\s+la\s+seguridad\s+ciudadana\b|\bseguridad\s+ciudadana\b/, weight: 14, label: 'LO 4/2015 Seguridad Ciudadana' },
    { pattern: /\bidentificacion\s+de\s+personas\b.*\b(?:6\s+horas|dependencias\s+policiales)\b|\bregistro\s+corporal\s+externo\b|\bdni\b.*\b(?:obligatorio|validez|extravio)\b|\bpasaporte\b.*\b(?:validez|expedicion)\b/, weight: 10, label: 'Identificación / DNI / Seguridad Ciudadana' },
  ],
  15: [
    { pattern: /\bley\s*8\/2011\b|\brd\s*704\/2011\b|\brdl?\s*12\/2018\b|\breal\s+decreto[\s-]ley\s+12\/2018\b|\binfraestructuras?\s+criticas?\b|\bcnpic\b|\boperador\s+critico\b|\bplan\s+nacional\s+de\s+proteccion\s+de\s+infraestructuras\b|\bplan\s+de\s+seguridad\s+del\s+operador\b|\bplan\s+de\s+proteccion\s+especifico\b/, weight: 14, label: 'Infraestructuras Críticas Ley 8/2011 / RD 704/2011 / RDL 12/2018' },
  ],
  16: [
    { pattern: /\bcircunstancia(?:s)?\s+(?:agravante|atenuante|eximente|mixta)\b|\breincidencia\b|\balevosia\b|\bensanamiento\b|\barrebato\b|\bobcecacion\b|\bmiedo\s+insuperable\b|\bestado\s+de\s+necesidad\b|\blegitima\s+defensa\b/, weight: 12, label: 'Circunstancias modificativas CP' },
    { pattern: /\bdolo\s+(?:directo|eventual)\b|\bimprudencia\s+(?:grave|menos\s+grave)\b|\btentativa\s+(?:acabada|inacabada)\b|\bconspiracion\b|\bproposicion\b|\bprovocacion\b|\binductor\b|\bcooperador\s+necesario\b|\bcomplice\b|\berror\s+de\s+(?:tipo|prohibicion)\b|\bretroactividad\s+en\s+las\s+leyes\s+penales\b|\bley(?:es)?\s+penal(?:es)?\s+mas\s+favorable\b|\bcodigo\s+penal\s+vigente\b/, weight: 12, label: 'Teoría del delito / Ley penal CP Libro I' },
    { pattern: /\bpena\s+(?:grave|menos\s+grave|leve|privativa\s+de\s+libertad|de\s+prision\s+permanente)\b|\bconcurso\s+(?:real|ideal|medial)\s+de\s+delitos\b|\bdelito\s+continuado\b|\bprescripcion\s+de\s+(?:los\s+delitos|las\s+penas)\b|\bresponsabilidad\s+penal\s+de\s+las\s+personas\s+juridicas\b|\bart(?:iculo|\.)\s*(?:[1-9]|[1-9]\d|1[0-3]\d)\b.*\b(?:cp|codigo\s+penal)\b/, weight: 12, label: 'CP Libro I (arts. 1-137)' },
  ],
  17: [
    { pattern: /\bhomicidio\b|\basesinato\b|\binduccion\s+al\s+suicidio\b|\bcooperacion\s+al\s+suicidio\b|\baborto\b|\blesiones\s+al\s+feto\b|\bdelito\s+de\s+lesiones\b|\brina\s+tumultuaria\b|\bdetencion\s+ilegal\b|\bsecuestro\b|\bamenazas\b|\bcoacciones\b|\bmatrimonio\s+forzado\b|\bacecho\b|\bstalking\b|\btrata\s+de\s+seres\s+humanos\b|\btortura\b.*\bcodigo\s+penal\b/, weight: 13, label: 'CP II (Homicidio, asesinato, lesiones, detención ilegal, tortura)' },
    { pattern: /\b(?:reo\s+de\s+violacion|delito\s+de\s+(?:violacion|agresion\s+sexual|acoso\s+sexual|abuso\s+sexual|exhibicionismo|prostitucion)|libertad\s+sexual|omision\s+del\s+deber\s+de\s+socorro)\b/, weight: 12, label: 'CP II (Libertad sexual / personas)' },
    { pattern: /\bart(?:iculo|\.)\s*(?:13[89]|1[4-8]\d|19[0-4])\b.*\b(?:cp|codigo\s+penal)\b|\b(?:cp|codigo\s+penal)\b.*\bart(?:iculo|\.)\s*(?:13[89]|1[4-8]\d|19[0-4])\b/, weight: 12, label: 'CP arts. 138-194' },
  ],
  18: [
    { pattern: /\bhurto\b|\brobo\s+con\s+(?:fuerza|violencia|intimidacion)\b|\bescalamiento\b|\bllaves\s+falsas\b|\bextorsion\b|\brobo\s+y\s+hurto\s+de\s+uso\s+de\s+vehiculos\b|\busurpacion\b|\bestafa\b(?!\s+informatica)|\bapropiacion\s+indebida\b|\badministracion\s+desleal\b|\breceptacion\b|\bblanqueo\s+de\s+capitales\b|\bdelito\s+de\s+danos\b(?!\s+informaticos)/, weight: 13, label: 'CP III (Patrimonio y orden socioeconómico)' },
    { pattern: /\bart(?:iculo|\.)\s*(?:23[4-9]|2[4-9]\d|30[0-4])\b.*\b(?:cp|codigo\s+penal)\b|\b(?:cp|codigo\s+penal)\b.*\bart(?:iculo|\.)\s*(?:23[4-9]|2[4-9]\d|30[0-4])\b/, weight: 12, label: 'CP arts. 234-304' },
  ],
  19: [
    { pattern: /\bdelito(?:s)?\s+contra\s+el\s+orden\s+publico\b|\bdelito(?:s)?\s+contra\s+la\s+administracion\s+publica\b|\batentado\s+contra\s+la\s+autoridad\b|\bresistencia\s+y\s+desobediencia\b|\bdesobediencia\s+grave\b|\bdesordenes\s+publicos\b|\bmalversacion\b|\bomision\s+del\s+deber\s+de\s+perseguir\s+delitos\b|\bprevaricacion\b|\bcohecho\b|\bfalsedad(?:es)?\s+(?:documental(?:es)?|en\s+documento)\b|\btenencia\s+ilicita\s+de\s+armas\b|\borganizacion\s+criminal\b|\bgrupo\s+criminal\b|\bdelitos\s+de\s+terrorismo\b/, weight: 13, label: 'CP IV (Orden público, Admón. Pública y falsedades)' },
    { pattern: /\bart(?:iculo|\.)\s*(?:39[0-9]|40[0-9]|41[0-9]|43[0-9]|54[4-9]|55\d|56[0-2])\b.*\b(?:cp|codigo\s+penal)\b/, weight: 12, label: 'CP Orden público / Admón. Pública' },
  ],
  20: [
    { pattern: /\bdelitos?\s+informaticos?\b|\bintimidad\s+digital\b|\bcibercriminalidad\b.*\bcodigo\s+penal\b|\bart(?:iculo|\.)\s*(?:19[7-9]|20[01]|248\.2|264)(?:\s*(?:bis|ter|quater|quinquies))?\b|\bart(?:iculo|\.)\s*588\s*(?:bis|ter|quater|quinquies|sexies|septies)?\b.*\blecrim\b|\b(?:danos\s+informaticos|estafa\s+informatica|acceso\s+ilicito\s+a\s+sistemas\s+informaticos|interceptacion\s+de\s+datos\s+informaticos|descubrimiento\s+y\s+revelacion\s+de\s+secretos)\b/, weight: 14, label: 'Delitos Informáticos e Intimidad Digital (CP arts. 197-201, 264 / 588 LECrim)' },
  ],
  21: [
    { pattern: /\blecrim\b|\bley\s+de\s+enjuiciamiento\s+criminal\b|\blo\s*6\/1984\b|\bhabeas\s+corpus\b|\btribunal\s+del\s+jurado\b|\blo\s*5\/1995\b|\blo\s*1\/2025\b|\bplanta\s+judicial\b|\bministerio\s+fiscal\b|\binstruccion\s+(?:de\s+la\s+)?ses\s*1\/2024\b/, weight: 14, label: 'LECrim / Ministerio Fiscal / LO 6/1984 / Jurado / LO 1/2025' },
    { pattern: /\b(?:detener\s+por\s+delitos\s+leves|derechos?\s+del\s+detenido|persona\s+detenida|plazo\s+de\s+detencion|72\s+horas|detencion\s+incomunicada|asistencia\s+letrada)\b/, weight: 12, label: 'Detención y derechos del detenido' },
    { pattern: /\b(?:obligacion\s+(?:de|a)\s+denunciar|no\s+obligacion\s+a\s+denunciar|denuncia\s+y\s+querella|querella|atestado\s+policial|policia\s+judicial|entrada\s+y\s+registro|agente\s+encubierto|entrega\s+vigilada|comunica\s+a\s+un\s+organo\s+judicial\s+la\s+existencia\s+de\s+unos\s+hechos)\b/, weight: 11, label: 'Denuncia / querella / diligencias LECrim' },
  ],
  22: [
    { pattern: /(?<!organica\s)(?<!lo\s)\bley\s*4\/2015\b(?!.*seguridad\s+ciudadana)|\bestatuto\s+de\s+la\s+victima\b|\bvictima\s+directa\b|\bvictima\s+indirecta\b|\boficinas?\s+de\s+asistencia\s+a\s+las\s+victimas\b|\bjusticia\s+restaurativa\b/, weight: 15, label: 'Estatuto de la Víctima Ley 4/2015' },
  ],
  23: [
    { pattern: /\blo\s*1\/2004\b|\bley\s+organica\s+1\/2004\b|\bviolencia\s+de\s+genero\b|\bviogen\b|\borden\s+de\s+proteccion\b|\bjuzgados?\s+de\s+violencia\s+sobre\s+la\s+mujer\b|\blo\s*3\/2007\b|\bley\s*4\/2023\b|\blgtbi\b|\bley\s*39\/2006\b|\bley\s+de\s+dependencia\b|\bautonomia\s+personal\s+y\s+atencion\s+a\s+las\s+personas\s+en\s+situacion\s+de\s+dependencia\b|\bvaloracion\s+policial\s+del\s+riesgo\b|\bvpr\b|\bvper\b|\binst\.?\s*ses\s*1\/2025\b/, weight: 14, label: 'LO 1/2004 / LO 3/2007 / Ley 4/2023 / Ley 39/2006' },
  ],
  24: [
    { pattern: /\bley\s*31\/1995\b|\blprl\b|\bprincipios\s+de\s+la\s+accion\s+preventiva\b|\bprevencion\s+de\s+riesgos\s+laborales\b(?!.*(?:policia\s+nacional|rd\s*2\/2006|rd\s*39\/1997|rd\s*67\/2010|vial|trafico|conduccion))/, weight: 12, label: 'PRL Conceptos básicos Ley 31/1995' },
    { pattern: /\bdelegados?\s+de\s+prevencion\b|\bcomite\s+de\s+seguridad\s+y\s+salud\b|\bevaluacion\s+de\s+riesgos\b|\bequipo\s+de\s+proteccion\s+individual\b|\binsst\b|\briesgo\s+grave\s+e\s+inminente\b|\baccidente\s+de\s+trabajo\b|\benfermedad\s+profesional\b/, weight: 10, label: 'Conceptos básicos PRL' },
  ],
  25: [
    { pattern: /\brd\s*2\/2006\b|\breal\s+decreto\s+2\/2006\b|\brd\s*67\/2010\b|\breal\s+decreto\s+67\/2010\b|\brd\s*39\/1997\b|\breal\s+decreto\s+39\/1997\b|\breglamento\s+de\s+los\s+servicios\s+de\s+prevencion\b|\bmarco\s+normativo\s+(?:de\s+la\s+|en\s+)?prl\b|\bcomision\s+de\s+seguridad\s+y\s+salud\s+laboral\s+policial\b|\bprl\s+en\s+la\s+policia\s+nacional\b|\bprevencion\s+de\s+riesgos\s+laborales\s+en\s+la\s+actividad\s+de\s+los\s+funcionarios\s+del\s+cuerpo\s+nacional\s+de\s+policia\b/, weight: 16, label: 'Marco normativo PRL: RD 39/1997, RD 67/2010 y RD 2/2006' },
  ],
  26: [
    { pattern: /\brgpd\b|\breglamento\s*\(ue\)\s*2016\/679\b|\blo\s*3\/2018\b|\bley\s+organica\s+3\/2018\b|\blopdgdd\b|\blo\s*7\/2021\b|\bley\s+organica\s+7\/2021\b|\bproteccion\s+de\s+datos\b|\baepd\b|\bagencia\s+espanola\s+de\s+proteccion\s+de\s+datos\b|\bdelegado\s+de\s+proteccion\s+de\s+datos\b|\bresponsable\s+del\s+tratamiento\b|\bencargado\s+del\s+tratamiento\b|\bbrecha\s+de\s+seguridad\b.*\bdatos\b/, weight: 15, label: 'Protección de Datos RGPD / LO 3/2018 / LO 7/2021' },
  ],
  27: [
    { pattern: /\bderechos\s+humanos\b|\bdudh\b|\bdeclaracion\s+universal\s+de\s+(?:los\s+)?derechos\s+humanos\b|\bcedh\b|\bconvenio\s+europeo\s+de\s+derechos\s+humanos\b|\btedh\b|\btribunal\s+europeo\s+de\s+derechos\s+humanos\b|\bopcat\b|\bprotocolo\s+facultativo\b.*\btortura\b|\bmecanismo\s+nacional\s+de\s+prevencion\s+de\s+la\s+tortura\b|\bcpt\b.*\btortura\b|\bpacto\s+internacional\s+de\s+derechos\b/, weight: 13, label: 'Derechos Humanos / DUDH / CEDH / OPCAT' },
  ],
  28: [
    { pattern: /\bglobalizacion\b|\bantiglobalizacion\b|\baltermundismo\b|\bforo\s+social\s+mundial\b|\bforo\s+economico\s+mundial\b|\bdavos\b|\battac\b|\btasa\s+tobin\b|\bglocalizacion\b|\bmcdonalizacion\b|\bbauman\b.*\bliquida\b|\bmanuel\s+castells\b|\bulrich\s+beck\b/, weight: 13, label: 'Globalización y Antiglobalización' },
  ],
  29: [
    { pattern: /\b(?:actitudes?\s+y\s+valores|prejuicio|estereotipo|xenofobia|racismo|etnocentrismo|relativismo\s+cultural|disonancia\s+cognitiva|allport|festinger|socializacion\s+(?:primaria|secundaria)|intolerancia|dogmatismo|discriminacion\s+positiva|teoria\s+del\s+contacto)\b/, weight: 12, label: 'Actitudes, Prejuicios y Estereotipos' },
  ],
  30: [
    { pattern: /\bdelito(?:s)?\s+de\s+odio\b|\bart(?:iculo|\.)\s*510\b|\bcodigo\s+europeo\s+de\s+etica\s+(?:de\s+la\s+)?policia\b|\bdeontologia\s+policial\b|\bprincipios\s+eticos\b|\binfradenuncia\b|\bincidentes?\s+de\s+odio\b|\baporofobia\b/, weight: 13, label: 'Ética Policial y Delitos de Odio' },
  ],
  31: [
    { pattern: /\bmovimientos?\s+migratorios?\b|\bsociologia\s+de\s+las\s+migraciones\b|\b(?:asimilacion|aculturacion|multiculturalismo|interculturalismo|melting\s+pot|guetizacion|segregacion\s+residencial|efectos?\s+push[\s-]pull|factores?\s+de\s+expulsion\s+y\s+atraccion|fuga\s+de\s+cerebros|remesas|emigracion|inmigracion)\b(?!.*(?:lo\s*4\/2000|rd\s*1155\/2024|rd\s*240\/2007|visado|expulsion\s+por\s+procedimiento))/, weight: 11, label: 'Inmigración y Movimientos Migratorios' },
  ],
  32: [
    { pattern: /\bgeografia\s+humana\b|\bdemografia\b|\btasa\s+de\s+(?:natalidad|mortalidad|fecundidad|crecimiento\s+vegetativo|dependencia)\b|\bpiramide\s+de\s+poblacion\b|\btransicion\s+demografica\b|\bmalthus\b|\becumene\b|\banecumene\b|\bmegalopolis\b|\bconurbacion\b|\barea\s+metropolitana\b|\burbanizacion\b|\bexodo\s+rural\b|\bdensidad\s+de\s+poblacion\b/, weight: 13, label: 'Geografía Humana y Demografía' },
  ],
  33: [
    { pattern: /\bcriminologia\b|\bteorias?\s+criminologicas?\b|\blombroso\b|\bferri\b|\bgarofalo\b|\bsutherland\b|\basociacion\s+diferencial\b|\bmerton\b|\banomia\b|\bventana(?:s)?\s+rotas?\b|\bescuela\s+de\s+chicago\b|\blabelling\s+approach\b|\betiquetado\b|\bcifra\s+negra\b|\bvictimizacion\b|\bdelincuencia\s+juvenil\b|\bprevencion\s+(?:primaria|secundaria|terciaria)\b.*\bdelincuencia\b|\bseguridad\s+(?:subjetiva|objetiva)\b/, weight: 13, label: 'Criminología y Seguridad' },
  ],
  34: [
    { pattern: /\bdrogodependencia\b|\bdrogas?\b|\bestupefacientes?\b|\bpsicotropicos?\b|\bsindrome\s+de\s+abstinencia\b|\btolerancia\s+(?:cruzada|inversa|farmacologica)\b|\bpolitoxicoman\b|\bpnsd\b|\bplan\s+nacional\s+sobre\s+drogas\b|\bopiac(?:eo|eos)\b|\bheroina\b|\bcocaina\b|\bcannabis\b|\bthc\b|\banfetamina\b|\bmdma\b|\bextasis\b|\blsd\b|\bketamina\b|\bfentanilo\b|\bbarbituricos?\b|\bbenzodiacepinas?\b/, weight: 13, label: 'Drogodependencias' },
  ],
  35: [
    { pattern: /(?<!organica\s)(?<!lo\s)\bley\s*7\/2021\b(?!.*proteccion\s+de\s+datos)|\bcambio\s+climatico\b|\btransicion\s+energetica\b|\bdesarrollo\s+sostenible\b|\bagenda\s+2030\b|\bods\b|\bobjetivos\s+de\s+desarrollo\s+sostenible\b|\binforme\s+brundtland\b|\bprotocolo\s+de\s+kioto\b|\bacuerdo\s+de\s+paris\b|\bcumbre\s+de\s+rio\b|\bhuella\s+(?:ecologica|de\s+carbono)\b|\befecto\s+invernadero\b|\beconomia\s+circular\b|\bbiodiversidad\b/, weight: 15, label: 'Ley 7/2021 Cambio Climático / Agenda 2030 / ODS / Desarrollo Sostenible' },
  ],
  36: [
    { pattern: /\bngle\b|\bgramatica\b|\bmorfologia\b|\bsintaxis\b|\boracion\s+(?:subordinada|coordinada|yuxtapuesta|impersonal|pasiva|reflexiva)\b|\bcomplemento\s+(?:directo|indirecto|circunstancial|de\s+regimen|predicativo|agente)\b|\bsintagma\s+(?:nominal|verbal|adjetival|preposicional|adverbial)\b|\bpronombre\b|\badverbio\b|\bconjuncion\b|\bpreposicion\b|\bleismo\b|\blaismo\b|\bloismo\b|\bdequeismo\b|\bqueismo\b|\bsubjuntivo\b|\bperifrasis\s+verbal\b/, weight: 12, label: 'Gramática NGLE' },
  ],
  37: [
    { pattern: /\bortografia\b|\bole\s*2010\b|\b(?:correctamente|incorrectamente)\s+escrita\b|\berror\s+ortografico\b|\bfalta\s+de\s+ortografia\b|\btilde\s+diacritica\b|\bdiptongo\b|\btriptongo\b|\bhiato\b|\bpalabra\s+(?:aguda|llana|esdrujula|sobresdrujula)\b|\bacentuacion\b|\bmayuscula\s+inicial\b|\bextranjerismo\b|\bpuntuacion\b.*\b(?:coma|punto\s+y\s+coma|dos\s+puntos)\b/, weight: 13, label: 'Ortografía OLE' },
  ],
  38: [
    { pattern: /\bsistema(?:s)?\s+operativo(?:s)?\b|\bkernel\b|\bnucleo\s+del\s+sistema\b|\bwindows\b|\blinux\b|\bunix\b|\bmacos\b|\bsistema\s+de\s+archivos\b|\bntfs\b|\bfat32\b|\bext4\b|\bmemoria\s+(?:virtual|ram|rom|cache)\b|\bpaginacion\b|\bplanificador\s+de\s+procesos\b|\bhilo(?:s)?\s+de\s+ejecucion\b|\bdeadlock\b|\bbios\b|\buefi\b|\bshell\b|\bpowershell\b|\bcomando\s+(?:chmod|grep|ls|dir|ipconfig|ping)\b/, weight: 12, label: 'Sistemas Operativos' },
  ],
  39: [
    { pattern: /\bmodelo\s+osi\b|\btcp\/ip\b|\bcapa\s+de\s+(?:enlace|red|transporte|sesion|presentacion|aplicacion|fisica)\b|\bprotocolo\s+(?:http|https|ftp|smtp|pop3|imap|dns|dhcp|ssh|arp|icmp|udp|tcp|snmp|tls|ssl)\b|\bdireccion\s+(?:ip|ipv4|ipv6|mac)\b|\bmascara\s+de\s+subred\b|\brouter\b|\bswitch\b|\bhub\b|\bfirewall\b|\bvlan\b|\bwifi\b|\bieee\s*802\b|\bpuerto\s+(?:20|21|22|23|25|53|80|110|143|443|3389)\b|\btopologia\s+(?:en\s+estrella|en\s+anillo|en\s+bus|en\s+malla)\b/, weight: 13, label: 'Redes Informáticas OSI / TCP-IP' },
  ],
  40: [
    { pattern: /\bciclo\s+de\s+inteligencia\b|\bosint\b|\bhumint\b|\bsigint\b|\bimint\b|\bgeoint\b|\bsocmint\b|\binteligencia\s+(?:estrategica|tactica|operativa|criminal|policial)\b|\bfuentes?\s+abiertas?\b|\bcontrainteligencia\b|\bsistema\s+almirante\b|\bcni\b|\bcentro\s+nacional\s+de\s+inteligencia\b|\bevaluacion\s+de\s+la\s+fuente\b|\b4x4\b.*\binteligencia\b/, weight: 13, label: 'Inteligencia y OSINT' },
  ],
  41: [
    { pattern: /\bciberdelincuencia\b|\bincibe\b|\bccn[\s-]cert\b|\bmalware\b|\bransomware\b|\bphishing\b|\bsmishing\b|\bvishing\b|\btroyano\b|\bkeylogger\b|\brootkit\b|\bspyware\b|\bbotnet\b|\bddos\b|\bdenegacion\s+de\s+servicio\b|\bataque\s+(?:man\s+in\s+the\s+middle|mitm|sql\s+injection|xss|fuerza\s+bruta|zero[\s-]day)\b|\bingenieria\s+social\b|\bdark\s*web\b|\bdeep\s*web\b|\btor\b|\bcriptomoneda\b|\bblockchain\b|\bcriptografia\b|\bhash\b|\bfirma\s+digital\b/, weight: 13, label: 'Ciberdelincuencia y Ciberseguridad' },
  ],
  42: [
    { pattern: /\breglamento\s+de\s+armas\b|\brd\s*137\/1993\b|\brd\s*726\/2020\b|\barmas?\s+de\s+fuego\b|\blicencia\s+de\s+armas\b|\bguia\s+de\s+pertenencia\b|\b(?:1ª|2ª|3ª|4ª|5ª|6ª|7ª|primera|segunda|tercera|cuarta|quinta|sexta|septima)\s+categoria\b.*\barma|\bcartucheria\b|\banima\s+(?:lisa|rayada)\b|\bcalibre\b|\bpercutor\b|\bcerrojo\b|\bpolvora\b|\bescopeta\b|\brevolver\b|\bpistola\b|\bcarabina\b|\barmas?\s+prohibidas?\b|\bbalistica\b/, weight: 13, label: 'Armas de Fuego RD 137/1993 y RD 726/2020' },
  ],
  43: [
    { pattern: /\bvehiculo(?:s)?\s+prioritario(?:s)?\b|\bsenal\s+v[\s-]?1\b|\bcarril\s+de\s+emergencia\b|\brd\s*1428\/2003\b|\brdl\s*6\/2015\b|\breglamento\s+general\s+de\s+circulacion\b|\breglamento\s+general\s+de\s+vehiculos\b|\bservicio\s+urgente\b|\baparato\s+emisor\s+de\s+senales\s+luminosas\b|\bprioridad\s+de\s+paso\b.*\b(?:prioritario|urgente|policia)\b|\bart(?:iculo|\.)\s*(?:67|68|69|70)\b.*\b(?:rgc|1428\/2003|circulacion|urgencia|prioritario)\b/, weight: 14, label: 'Vehículo Prioritario, RGC arts. 67-70, Señal V-1 y carril de emergencia' },
  ],
  44: [
    { pattern: /\bseguridad\s+(?:activa|pasiva)\b|\b(?:adas|abs|esp|ebs|bas|asr|airbag|cinturon\s+de\s+seguridad|reposacabezas|aquaplaning|subviraje|sobreviraje|tiempo\s+de\s+reaccion|distancia\s+de\s+(?:frenado|reaccion|detencion)|conduccion\s+(?:defensiva|evasiva|policial|en\s+condiciones\s+adversas)|transferencia\s+de\s+masas)\b/, weight: 14, label: 'Seguridad activa/pasiva, ABS/ESP/ADAS y tiempo de reacción' },
  ],
  45: [
    { pattern: /\bprl\s+en\s+seguridad\s+vial\b|\briesgos?\s+laborales?\s+en\s+seguridad\s+vial\b|\bseguridad\s+vial\s+laboral\b|\baccidente(?:s)?\s+in\s+itinere\b|\baccidente(?:s)?\s+en\s+mision\b|\bmantenimiento\s+preventivo\b.*\b(?:vehiculo|neumatico|freno|vial|coche|aceite)\b|\bmantenimiento\s+preventivo\s+del\s+vehiculo\b|\bfactor\s+(?:humano|via|vehiculo)\b.*\b(?:vial|accidente|trafico|conduccion)\b|\bfatiga\s+al\s+volante\b|\bsomnolencia\b.*\bconduccion\b|\balcoholemia\b|\btasa\s+de\s+alcohol\b|\bplan\s+de\s+movilidad\s+vial\b|\btrinomio\s+de\s+la\s+seguridad\s+vial\b/, weight: 14, label: 'PRL en Seguridad Vial, alcoholemia, mantenimiento preventivo e in itinere' },
  ],
};

const ENGLISH_QUESTION_REGEX =
  /\b(?:choose\s+the\s+correct|fill\s+in\s+the\s+blank|which\s+(?:sentence|word|option)\s+is\s+(?:correct|incorrect)|what\s+is\s+the\s+(?:meaning|synonym|antonym|past\s+participle)|complete\s+the\s+sentence|phrasal\s+verb|reported\s+speech|passive\s+voice|conditional\s+sentence)\b/i;

export interface LocalTopicClassification {
  currentBloque: StudyQuestionBlock;
  currentTema: number | null;
  bestBloque: StudyQuestionBlock;
  bestTema: number | null;
  bestScore: number;
  currentScore: number;
  secondBestTema: number | null;
  secondBestScore: number;
  confidence: 'high' | 'medium' | 'none';
  shouldReassign: boolean;
  isSuspectForCurrentTema: boolean;
  matchedLabels: string[];
}

export function isTopicVerified(
  q: Pick<StudyQuestion, 'topicVerifiedVersion' | 'topicLocked'>
): boolean {
  return q.topicLocked === true || q.topicVerifiedVersion === CURRENT_TOPIC_AUDIT_VERSION;
}

export function countPendingTopicVerification(bank: readonly StudyQuestion[]): number {
  let count = 0;
  for (const q of bank) {
    if (!isTopicVerified(q)) count += 1;
  }
  return count;
}

/**
 * Classifies a question deterministically against all 45 CNP syllabus topics
 * using ONLY question content (`enunciado`, `opciones`, `retroalimentacion`, `ref`).
 */
export function classifyQuestionTopicLocally(
  q: Pick<StudyQuestion, 'bloque' | 'tema' | 'topicNumber' | 'enunciado' | 'opciones' | 'retroalimentacion' | 'ref'>
): LocalTopicClassification {
  const stem = normalizeMatchText(q.enunciado || '');
  const opts = normalizeMatchText((q.opciones || []).map((o) => o?.texto || '').join(' '));
  const extra = normalizeMatchText(`${q.retroalimentacion || ''} ${q.ref || ''}`);
  const fullText = `${stem} ${opts} ${extra}`.trim();

  if (q.bloque === 'PSICOTECNICOS') {
    return {
      currentBloque: q.bloque,
      currentTema: null,
      bestBloque: 'PSICOTECNICOS',
      bestTema: null,
      bestScore: 10,
      currentScore: 10,
      secondBestTema: null,
      secondBestScore: 0,
      confidence: 'high',
      shouldReassign: false,
      isSuspectForCurrentTema: false,
      matchedLabels: ['Psicotécnicos'],
    };
  }

  if (q.bloque === 'INGLES' || ENGLISH_QUESTION_REGEX.test(stem)) {
    const shouldMoveToIngles = q.bloque !== 'INGLES' && ENGLISH_QUESTION_REGEX.test(stem);
    return {
      currentBloque: q.bloque,
      currentTema: q.tema,
      bestBloque: 'INGLES',
      bestTema: null,
      bestScore: 14,
      currentScore: q.bloque === 'INGLES' ? 14 : 0,
      secondBestTema: null,
      secondBestScore: 0,
      confidence: 'high',
      shouldReassign: shouldMoveToIngles,
      isSuspectForCurrentTema: shouldMoveToIngles,
      matchedLabels: ['Inglés'],
    };
  }

  const scores = new Map<number, { score: number; labels: string[] }>();

  for (let tema = 1; tema <= 45; tema += 1) {
    const rules = TOPIC_RULES[tema];
    if (!rules) continue;
    let total = 0;
    const labels: string[] = [];
    for (const rule of rules) {
      if (rule.pattern.test(stem)) {
        total += rule.weight * 1.25;
        labels.push(rule.label);
      } else if (rule.pattern.test(fullText)) {
        total += rule.weight * 0.85;
        labels.push(rule.label);
      }
    }
    if (total > 0) {
      scores.set(tema, { score: Number(total.toFixed(2)), labels });
    }
  }

  // ============================================================================
  // PRIORITY 2 DETERMINISTIC DISAMBIGUATION GUARDS
  // ============================================================================

  // Guard 1: LO 4/2015 (Seguridad Ciudadana -> T14) vs Ley 4/2015 (Estatuto de la Víctima -> T22)
  const hasLO4_2015 = /\b(?:lo\s*4\/2015|ley\s+organica\s+4\/2015)\b/.test(fullText);
  const hasLey4_2015Victima =
    /(?<!organica\s)(?<!lo\s)\bley\s*4\/2015\b/.test(fullText) ||
    /\bestatuto\s+de\s+la\s+victima\b/.test(fullText);
  if (hasLO4_2015 && !/\bestatuto\s+de\s+la\s+victima\b/.test(fullText)) {
    scores.delete(22);
  } else if (hasLey4_2015Victima && !hasLO4_2015) {
    scores.delete(14);
  }

  // Guard 2: LO 7/2021 (Protección de Datos Penal -> T26) vs Ley 7/2021 (Cambio Climático -> T35)
  const hasLO7_2021 = /\b(?:lo\s*7\/2021|ley\s+organica\s+7\/2021)\b/.test(fullText);
  const hasLey7_2021Clima =
    /(?<!organica\s)(?<!lo\s)\bley\s*7\/2021\b/.test(fullText) && !hasLO7_2021;
  if (hasLO7_2021) {
    scores.delete(35);
  } else if (hasLey7_2021Clima) {
    scores.delete(26);
  }

  // Guard 3: Extranjería T11 (sanciones/expulsión/CIE arts. 50-66) vs T10 (entrada/residencia/RD 240/2007)
  const t10 = scores.get(10);
  const t11 = scores.get(11);
  if (t11 && t11.score >= 10 && t10 && !/\brd\s*240\/2007\b/.test(fullText)) {
    const reduced = Math.max(0, Number((t10.score - 10).toFixed(2)));
    if (reduced <= 0) scores.delete(10);
    else scores.set(10, { score: reduced, labels: t10.labels });
  }

  // Guard 4: Asilo / Protección Internacional (T12) overrides generic extranjería (T10)
  const t12 = scores.get(12);
  if (t12 && t12.score >= 12 && scores.has(10)) {
    const cur10 = scores.get(10)!;
    const reduced = Math.max(0, Number((cur10.score - 10).toFixed(2)));
    if (reduced <= 0) scores.delete(10);
    else scores.set(10, { score: reduced, labels: cur10.labels });
  }

  // Guard 5: Marco normativo PRL (T25: RD 39/1997, RD 67/2010, RD 2/2006) overrides general PRL (T24)
  // AND strictly prevents RD 2/2006 from landing in Tema 8 (DGP)
  const t24 = scores.get(24);
  const t25 = scores.get(25);
  if (t25 && t25.score >= 11) {
    if (t24) {
      const reduced = Math.max(0, Number((t24.score - 12).toFixed(2)));
      if (reduced <= 0) scores.delete(24);
      else scores.set(24, { score: reduced, labels: t24.labels });
    }
    if (/\brd\s*2\/2006\b|\breal\s+decreto\s+2\/2006\b|\bprl\s+en\s+la\s+policia\s+nacional\b/.test(fullText)) {
      scores.delete(8);
    }
  }

  // Guard 6: Delitos informáticos e intimidad digital (T20: arts. 197-201, 264, 588 LECrim)
  // overrides generic T17 / T18 / T21 overlap
  const t20 = scores.get(20);
  if (t20 && t20.score >= 11) {
    for (const rival of [17, 18, 21] as const) {
      const entry = scores.get(rival);
      if (entry && /\b(?:informatic|intimidad\s+digital|197|198|199|200|201|264|248\.2|588)\b/.test(fullText)) {
        const reduced = Math.max(0, Number((entry.score - 11).toFixed(2)));
        if (reduced <= 0) scores.delete(rival);
        else scores.set(rival, { score: reduced, labels: entry.labels });
      }
    }
  }

  // Guard 7: Delitos de odio art. 510 CP (T30) overrides general Penal (T16)
  const t30 = scores.get(30);
  const t16 = scores.get(16);
  if (t30 && t30.score >= 11 && t16) {
    const reduced = Math.max(0, Number((t16.score - 8).toFixed(2)));
    if (reduced <= 0) scores.delete(16);
    else scores.set(16, { score: reduced, labels: t16.labels });
  }

  // Guard 8: PRL en Seguridad Vial (T45) overrides generic PRL (T24) when road safety / in itinere / alcoholemia
  const t45 = scores.get(45);
  if (t45 && t45.score >= 11 && scores.has(24)) {
    const cur24 = scores.get(24)!;
    const reduced = Math.max(0, Number((cur24.score - 10).toFixed(2)));
    if (reduced <= 0) scores.delete(24);
    else scores.set(24, { score: reduced, labels: cur24.labels });
  }

  // Guard 9: Seguridad activa/pasiva/ADAS/tiempo de reacción (T44) & PRL en Seguridad Vial (T45)
  // disambiguate cleanly from Vehículo Prioritario / Señal V-1 / RGC (T43)
  const t44 = scores.get(44);
  if (
    t44 &&
    t44.score >= 12 &&
    scores.has(43) &&
    !/\bsenal\s+v[\s-]?1\b|\bcarril\s+de\s+emergencia\b|\brd\s*1428\/2003\b/.test(fullText)
  ) {
    const cur43 = scores.get(43)!;
    const reduced = Math.max(0, Number((cur43.score - 12).toFixed(2)));
    if (reduced <= 0) scores.delete(43);
    else scores.set(43, { score: reduced, labels: cur43.labels });
  }
  if (
    t45 &&
    t45.score >= 12 &&
    scores.has(43) &&
    !/\bsenal\s+v[\s-]?1\b|\bcarril\s+de\s+emergencia\b/.test(fullText)
  ) {
    const cur43 = scores.get(43)!;
    const reduced = Math.max(0, Number((cur43.score - 12).toFixed(2)));
    if (reduced <= 0) scores.delete(43);
    else scores.set(43, { score: reduced, labels: cur43.labels });
  }

  // Rank candidates
  const ranked = Array.from(scores.entries()).sort((a, b) => b[1].score - a[1].score);
  const best = ranked[0] ?? null;
  const second = ranked[1] ?? null;

  const resolvedCurrent = resolveQuestionTopicNumber(q);
  const currentTema = resolvedCurrent >= 1 && resolvedCurrent <= 45 ? resolvedCurrent : null;
  const currentScore = currentTema !== null ? (scores.get(currentTema)?.score ?? 0) : 0;

  if (!best) {
    return {
      currentBloque: q.bloque,
      currentTema,
      bestBloque: q.bloque,
      bestTema: currentTema,
      bestScore: 0,
      currentScore: 0,
      secondBestTema: null,
      secondBestScore: 0,
      confidence: 'none',
      shouldReassign: false,
      isSuspectForCurrentTema: currentTema !== null,
      matchedLabels: [],
    };
  }

  const [bestTema, bestEntry] = best;
  const secondBestTema = second ? second[0] : null;
  const secondBestScore = second ? second[1].score : 0;

  const isHighConfidence =
    bestEntry.score >= 10 &&
    (secondBestScore === 0 || bestEntry.score - secondBestScore >= 4 || bestEntry.score >= secondBestScore * 1.45);
  const isMediumConfidence = !isHighConfidence && bestEntry.score >= 7;

  const clearlyBeatsCurrent =
    bestTema !== currentTema &&
    bestEntry.score >= 10 &&
    currentScore <= 3 &&
    (secondBestScore === 0 || bestEntry.score - secondBestScore >= 3 || bestEntry.score >= secondBestScore * 1.35);

  const overwhelminglyBeatsCurrent =
    bestTema !== currentTema &&
    bestEntry.score >= 15 &&
    bestEntry.score >= Math.max(currentScore * 2, currentScore + 8);

  const shouldReassign = clearlyBeatsCurrent || overwhelminglyBeatsCurrent;

  const isSuspectForCurrentTema =
    shouldReassign ||
    (currentTema !== null && currentScore === 0) ||
    (bestTema !== currentTema && bestEntry.score >= 7 && bestEntry.score > currentScore);

  return {
    currentBloque: q.bloque,
    currentTema,
    bestBloque: 'TEORIA',
    bestTema,
    bestScore: bestEntry.score,
    currentScore,
    secondBestTema,
    secondBestScore,
    confidence: isHighConfidence ? 'high' : isMediumConfidence ? 'medium' : 'none',
    shouldReassign,
    isSuspectForCurrentTema,
    matchedLabels: bestEntry.labels,
  };
}

export interface StrictTopicHierarchyResult {
  topicNumber: number; // 1..45 or 0 (Sin clasificar / Revisar)
  topicName: string;
  bloque: StudyQuestionBlock;
  source: 'explicit' | 'deterministic' | 'unclassified';
  confidence: 'high' | 'low';
  reason: string;
}

/**
 * Strict 3-priority classification engine (Priority 1 + Priority 2 deterministic stages):
 * - Priority 1: Explicit document / answer-key topic tag (e.g. "Tema 22: Estatuto de la víctima")
 *   is ALWAYS preserved verbatim without overwriting via generic heuristics.
 * - Priority 2: Deterministic disambiguation rules (LO 4/2015 vs Ley 4/2015, RD 2/2006 -> T25, etc.).
 * - Fallback: Returns `topicNumber: 0` ("Sin clasificar / Revisar") — NEVER defaults to Tema 1.
 */
export function classifyQuestionWithStrictHierarchy(params: {
  explicitTopicHint?: number | string | null;
  documentText?: string;
  question: Pick<
    StudyQuestion,
    'bloque' | 'tema' | 'topicNumber' | 'enunciado' | 'opciones' | 'retroalimentacion' | 'ref'
  >;
}): StrictTopicHierarchyResult {
  if (params.question.bloque === 'INGLES') {
    return {
      topicNumber: 0,
      topicName: 'Inglés',
      bloque: 'INGLES',
      source: 'explicit',
      confidence: 'high',
      reason: 'Bloque Inglés',
    };
  }
  if (params.question.bloque === 'PSICOTECNICOS') {
    return {
      topicNumber: 0,
      topicName: 'Psicotécnicos',
      bloque: 'PSICOTECNICOS',
      source: 'explicit',
      confidence: 'high',
      reason: 'Bloque Psicotécnicos',
    };
  }

  // Priority 1: Explicit topic tag from document / header / hint
  const explicitFromHint = extractExactTopicNumber(params.explicitTopicHint);
  if (explicitFromHint !== null && explicitFromHint >= 1 && explicitFromHint <= 45) {
    return {
      topicNumber: explicitFromHint,
      topicName: getCanonicalTopicName(explicitFromHint),
      bloque: 'TEORIA',
      source: 'explicit',
      confidence: 'high',
      reason: `Etiqueta explícita del documento (Tema ${explicitFromHint})`,
    };
  }

  const explicitFromDoc = params.documentText
    ? extractExplicitTopicTagFromText(params.documentText)
    : null;
  if (explicitFromDoc !== null && explicitFromDoc >= 1 && explicitFromDoc <= 45) {
    return {
      topicNumber: explicitFromDoc,
      topicName: getCanonicalTopicName(explicitFromDoc),
      bloque: 'TEORIA',
      source: 'explicit',
      confidence: 'high',
      reason: `Etiqueta explícita del documento (Tema ${explicitFromDoc})`,
    };
  }

  // Priority 2: Deterministic disambiguation rules
  const local = classifyQuestionTopicLocally(params.question);
  if (local.bestBloque === 'INGLES') {
    return {
      topicNumber: 0,
      topicName: 'Inglés',
      bloque: 'INGLES',
      source: 'deterministic',
      confidence: 'high',
      reason: 'Detectada pregunta de idioma inglés',
    };
  }
  if (
    local.bestTema !== null &&
    local.bestTema >= 1 &&
    local.bestTema <= 45 &&
    (local.confidence === 'high' || local.bestScore >= 10)
  ) {
    return {
      topicNumber: local.bestTema,
      topicName: getCanonicalTopicName(local.bestTema),
      bloque: 'TEORIA',
      source: 'deterministic',
      confidence: 'high',
      reason: local.matchedLabels.slice(0, 2).join(' · ') || `Regla determinista Tema ${local.bestTema}`,
    };
  }

  // Never default to Tema 1 on uncertainty
  return {
    topicNumber: UNCLASSIFIED_TOPIC_NUMBER,
    topicName: UNCLASSIFIED_TOPIC_NAME,
    bloque: 'TEORIA',
    source: 'unclassified',
    confidence: 'low',
    reason: 'Sin señal determinista inequívoca (pendiente de revisión o clasificación IA)',
  };
}

export interface LocalBankReclassificationResult {
  nextQuestions: StudyQuestion[];
  changedQuestions: StudyQuestion[];
  movedCount: number;
  locallyConfirmedCount: number;
  movedFromCounts: Record<number, number>;
  movedToCounts: Record<number, number>;
}

/**
 * Runs instant deterministic topic reclassification across the entire question bank (< 50ms for 5,000 Qs).
 * - NEVER touches questions with `topicLocked === true` (even if `forceAll` is true).
 * - Never overwrites questions already verified by AI/user with `CURRENT_TOPIC_AUDIT_VERSION`
 *   unless `forceAll` is explicitly true.
 * - Moves clearly misclassified questions immediately to their true official `tema`/`topicNumber` (1..45) or `INGLES`.
 */
export function reclassifyQuestionBankLocally(
  questions: readonly StudyQuestion[],
  options?: { forceAll?: boolean }
): LocalBankReclassificationResult {
  const forceAll = Boolean(options?.forceAll);
  const nextQuestions: StudyQuestion[] = [];
  const changedQuestions: StudyQuestion[] = [];
  const movedFromCounts: Record<number, number> = {};
  const movedToCounts: Record<number, number> = {};
  let movedCount = 0;
  let locallyConfirmedCount = 0;

  for (const q of questions) {
    if (q.topicLocked === true) {
      nextQuestions.push(q);
      continue;
    }
    if (!forceAll && isTopicVerified(q)) {
      nextQuestions.push(q);
      continue;
    }

    const res = classifyQuestionTopicLocally(q);

    if (res.shouldReassign) {
      const nextTema = res.bestBloque === 'TEORIA' ? (res.bestTema ?? UNCLASSIFIED_TOPIC_NUMBER) : null;
      const nextTopicNumber = res.bestBloque === 'TEORIA' ? (nextTema ?? UNCLASSIFIED_TOPIC_NUMBER) : 0;
      const nextTopicName =
        res.bestBloque === 'INGLES'
          ? 'Inglés'
          : res.bestBloque === 'PSICOTECNICOS'
            ? 'Psicotécnicos'
            : getCanonicalTopicName(nextTopicNumber);

      const updated: StudyQuestion = {
        ...q,
        bloque: res.bestBloque,
        tema: nextTema,
        topicNumber: nextTopicNumber,
        topicName: nextTopicName,
        topicVerifiedVersion: res.confidence === 'high' ? CURRENT_TOPIC_AUDIT_VERSION : q.topicVerifiedVersion,
      };
      nextQuestions.push(updated);
      changedQuestions.push(updated);
      movedCount += 1;
      if (typeof q.tema === 'number') {
        movedFromCounts[q.tema] = (movedFromCounts[q.tema] || 0) + 1;
      }
      if (typeof updated.tema === 'number') {
        movedToCounts[updated.tema] = (movedToCounts[updated.tema] || 0) + 1;
      }
      continue;
    }

    if (
      res.confidence === 'high' &&
      res.bestBloque === q.bloque &&
      res.bestTema === q.tema &&
      res.currentScore >= 12 &&
      res.secondBestScore <= 4
    ) {
      const nextTopicNumber = q.bloque === 'TEORIA' ? (q.tema ?? UNCLASSIFIED_TOPIC_NUMBER) : 0;
      const stamped: StudyQuestion = {
        ...q,
        topicNumber: nextTopicNumber,
        topicName:
          q.bloque === 'TEORIA'
            ? getCanonicalTopicName(nextTopicNumber)
            : q.bloque === 'INGLES'
              ? 'Inglés'
              : 'Psicotécnicos',
        topicVerifiedVersion: CURRENT_TOPIC_AUDIT_VERSION,
      };
      nextQuestions.push(stamped);
      changedQuestions.push(stamped);
      locallyConfirmedCount += 1;
      continue;
    }

    nextQuestions.push(q);
  }

  return {
    nextQuestions,
    changedQuestions,
    movedCount,
    locallyConfirmedCount,
    movedFromCounts,
    movedToCounts,
  };
}

/**
 * Picks unverified, unlocked questions to send to `/api/study/verify-topic-questions`.
 */
export function pickPendingTopicVerificationBatch(
  bank: readonly StudyQuestion[],
  options: {
    batchSize?: number;
    priorityTemas?: readonly number[];
    restrictToPriorityTemas?: boolean;
    skipIds?: ReadonlySet<string>;
  } = {}
): StudyQuestion[] {
  const safeSize = Math.max(1, Math.min(40, Math.round(options.batchSize ?? 20)));
  const prioritySet = new Set(options.priorityTemas ?? []);
  const restrict = Boolean(options.restrictToPriorityTemas);
  const skip = options.skipIds;

  const tier1SuspectPriority: StudyQuestion[] = [];
  const tier2UnverifiedPriority: StudyQuestion[] = [];
  const tier3SuspectOther: StudyQuestion[] = [];
  const tier4UnverifiedOther: StudyQuestion[] = [];

  for (const q of bank) {
    if (q.topicLocked === true) continue;
    if (isTopicVerified(q)) continue;
    if (skip && skip.has(q.id)) continue;
    if (q.bloque === 'PSICOTECNICOS') continue;

    const topicNum = resolveQuestionTopicNumber(q);
    const inPriority = prioritySet.size > 0 && topicNum >= 0 && prioritySet.has(topicNum);
    if (restrict && !inPriority) continue;

    const cls = classifyQuestionTopicLocally(q);
    if (inPriority) {
      if (cls.isSuspectForCurrentTema || topicNum === 0) tier1SuspectPriority.push(q);
      else tier2UnverifiedPriority.push(q);
    } else {
      if (cls.isSuspectForCurrentTema || topicNum === 0) tier3SuspectOther.push(q);
      else tier4UnverifiedOther.push(q);
    }
  }

  return [
    ...tier1SuspectPriority,
    ...tier2UnverifiedPriority,
    ...tier3SuspectOther,
    ...tier4UnverifiedOther,
  ].slice(0, safeSize);
}

export interface TopicVerificationVerdict {
  id: string;
  bloque: StudyQuestionBlock;
  tema?: number | null;
  topicNumber?: number;
  confidence?: 'high' | 'low';
  reason?: string;
  motivo?: string;
}

/**
 * Applies verified topic verdicts returned by `/api/study/verify-topic-questions`
 * into the question bank.
 * - NEVER modifies `topicLocked === true` questions.
 * - If `confidence === 'low'` or `topicNumber`/`tema` is outside 1..45, assigns `0` ("Sin clasificar / Revisar")
 *   instead of ever defaulting to Tema 1!
 */
export function applyTopicVerificationVerdicts(
  batchQuestions: readonly StudyQuestion[],
  verdicts: readonly TopicVerificationVerdict[]
): {
  updates: StudyQuestion[];
  movedCount: number;
  confirmedCount: number;
} {
  const byId = new Map<string, TopicVerificationVerdict>();
  for (const v of verdicts) {
    if (v && typeof v.id === 'string') {
      byId.set(v.id, v);
    }
  }

  const updates: StudyQuestion[] = [];
  let movedCount = 0;
  let confirmedCount = 0;

  for (const q of batchQuestions) {
    if (q.topicLocked === true) continue;
    const verdict = byId.get(q.id);
    if (!verdict) continue;

    const nextBloque: StudyQuestionBlock =
      verdict.bloque === 'INGLES' || verdict.bloque === 'PSICOTECNICOS'
        ? verdict.bloque
        : 'TEORIA';

    let nextTema: number | null = null;
    let nextTopicNumber = 0;
    let nextTopicName =
      nextBloque === 'INGLES'
        ? 'Inglés'
        : nextBloque === 'PSICOTECNICOS'
          ? 'Psicotécnicos'
          : UNCLASSIFIED_TOPIC_NAME;

    if (nextBloque === 'TEORIA') {
      const candidateNum =
        typeof verdict.topicNumber === 'number'
          ? verdict.topicNumber
          : typeof verdict.tema === 'number'
            ? verdict.tema
            : null;
      const isValidCandidate =
        candidateNum !== null &&
        Number.isInteger(candidateNum) &&
        candidateNum >= 1 &&
        candidateNum <= 45;

      if (verdict.confidence === 'low' || !isValidCandidate) {
        nextTema = UNCLASSIFIED_TOPIC_NUMBER;
        nextTopicNumber = UNCLASSIFIED_TOPIC_NUMBER;
        nextTopicName = UNCLASSIFIED_TOPIC_NAME;
      } else {
        nextTema = candidateNum;
        nextTopicNumber = candidateNum;
        nextTopicName = getCanonicalTopicName(candidateNum);
      }
    }

    const currentTopicNum = resolveQuestionTopicNumber(q);
    const moved =
      nextBloque !== q.bloque ||
      (nextBloque === 'TEORIA' && nextTopicNumber !== currentTopicNum);
    if (moved) movedCount += 1;
    else confirmedCount += 1;

    updates.push({
      ...q,
      bloque: nextBloque,
      tema: nextTema,
      topicNumber: nextTopicNumber,
      topicName: nextTopicName,
      topicVerifiedVersion: CURRENT_TOPIC_AUDIT_VERSION,
    });
  }

  return { updates, movedCount, confirmedCount };
}

// ============================================================================
// BANK AUDIT MODAL ENGINE (PHASE 1 DETERMINISTIC + PHASE 2 AI REVIEW TABLE)
// ============================================================================

export type TopicAuditScope = 'all' | number; // 'all', 0 (Sin clasificar), or 1..45

export interface TopicAuditProposal {
  questionId: string;
  enunciado: string;
  currentBloque: StudyQuestionBlock;
  currentTopicNumber: number; // 0..45 for TEORIA, -1 for non-TEORIA
  proposedBloque: StudyQuestionBlock;
  proposedTopicNumber: number; // 0..45 for TEORIA, -1 for non-TEORIA
  confidence: 'high' | 'low';
  reason: string;
  source: 'deterministic' | 'ai';
  selected: boolean;
}

export interface Phase1AuditSummary {
  proposals: TopicAuditProposal[];
  scannedCount: number;
  skippedLockedCount: number;
  malformedCount: number;
  misclassifiedCount: number;
  /** Unlocked TEORIA questions inside scope that Phase 1 did not deterministically resolve and can be sent to Phase 2 AI */
  aiCandidates: StudyQuestion[];
}

function matchesAuditScope(q: StudyQuestion, scope: TopicAuditScope): boolean {
  if (scope === 'all') return true;
  if (q.bloque !== 'TEORIA') return false;
  return resolveQuestionTopicNumber(q) === scope;
}

/**
 * Phase 1 (instant, 0 AI calls) bank audit:
 * - Strictly skips `topicLocked === true` questions.
 * - Detects malformed `topicNumber` / `tema` / missing canonical `topicName`.
 * - Detects obvious cross-topic misclassifications via Priority 2 deterministic rules
 *   (e.g., RD 2/2006 in T8 -> T25, Ley 4/2015 in T14 -> T22, Ley 7/2021 in T26 -> T35, etc.).
 * - Never modifies the bank directly: returns reviewable proposals with checkboxes.
 */
export function buildPhase1DeterministicAuditProposals(
  questions: readonly StudyQuestion[],
  scope: TopicAuditScope = 'all'
): Phase1AuditSummary {
  const proposals: TopicAuditProposal[] = [];
  const aiCandidates: StudyQuestion[] = [];
  let scannedCount = 0;
  let skippedLockedCount = 0;
  let malformedCount = 0;
  let misclassifiedCount = 0;

  for (const q of questions) {
    if (!matchesAuditScope(q, scope)) continue;

    if (q.topicLocked === true) {
      skippedLockedCount += 1;
      continue;
    }

    scannedCount += 1;
    if (q.bloque === 'PSICOTECNICOS') continue;

    const currentTopicNum = resolveQuestionTopicNumber(q);
    const hasMalformedTopicFields =
      q.bloque === 'TEORIA' &&
      (q.topicNumber !== currentTopicNum ||
        q.tema !== currentTopicNum ||
        !q.topicName ||
        q.topicName !== getCanonicalTopicName(currentTopicNum));

    const cls = classifyQuestionTopicLocally(q);

    // Case A: Clear deterministic cross-topic mismatch (or unclassified resolved deterministically)
    const deterministicResolvedUnclassified =
      q.bloque === 'TEORIA' &&
      currentTopicNum === 0 &&
      cls.bestBloque === 'TEORIA' &&
      cls.bestTema !== null &&
      cls.bestTema >= 1 &&
      cls.bestTema <= 45 &&
      (cls.confidence === 'high' || cls.bestScore >= 10);

    if (cls.shouldReassign || deterministicResolvedUnclassified) {
      const proposedBloque = cls.bestBloque;
      const proposedTopicNum =
        proposedBloque === 'TEORIA'
          ? (cls.bestTema ?? UNCLASSIFIED_TOPIC_NUMBER)
          : -1;
      const reasonText =
        cls.matchedLabels.slice(0, 2).join(' · ') ||
        (proposedBloque === 'INGLES'
          ? 'Enunciado en idioma inglés'
          : `Regla determinista → Tema ${proposedTopicNum}`);

      proposals.push({
        questionId: q.id,
        enunciado: q.enunciado,
        currentBloque: q.bloque,
        currentTopicNumber: currentTopicNum,
        proposedBloque,
        proposedTopicNumber: proposedTopicNum,
        confidence: cls.confidence === 'high' ? 'high' : 'low',
        reason: reasonText,
        source: 'deterministic',
        selected: true,
      });
      misclassifiedCount += 1;
      continue;
    }

    // Case B: Malformed topic metadata (e.g. missing topicNumber/topicName or invalid range)
    if (hasMalformedTopicFields) {
      proposals.push({
        questionId: q.id,
        enunciado: q.enunciado,
        currentBloque: q.bloque,
        currentTopicNumber: currentTopicNum,
        proposedBloque: 'TEORIA',
        proposedTopicNumber: currentTopicNum,
        confidence: currentTopicNum >= 1 ? 'high' : 'low',
        reason:
          currentTopicNum === 0
            ? 'Tema inválido o ausente → normalizado a Sin clasificar (0)'
            : `Normalizar topicNumber=${currentTopicNum} y nombre canónico`,
        source: 'deterministic',
        selected: true,
      });
      malformedCount += 1;
      if (currentTopicNum === 0 || cls.isSuspectForCurrentTema) {
        aiCandidates.push(q);
      }
      continue;
    }

    // Otherwise, collect as candidate for optional Phase 2 AI verification (prioritizing suspect / unclassified)
    if (q.bloque === 'TEORIA') {
      aiCandidates.push(q);
    }
  }

  // Sort AI candidates: unclassified (0) first, then suspect, then unverified, then rest
  aiCandidates.sort((a, b) => {
    const aNum = resolveQuestionTopicNumber(a);
    const bNum = resolveQuestionTopicNumber(b);
    const aScore =
      (aNum === 0 ? 4 : 0) +
      (classifyQuestionTopicLocally(a).isSuspectForCurrentTema ? 2 : 0) +
      (!isTopicVerified(a) ? 1 : 0);
    const bScore =
      (bNum === 0 ? 4 : 0) +
      (classifyQuestionTopicLocally(b).isSuspectForCurrentTema ? 2 : 0) +
      (!isTopicVerified(b) ? 1 : 0);
    return bScore - aScore;
  });

  return {
    proposals,
    scannedCount,
    skippedLockedCount,
    malformedCount,
    misclassifiedCount,
    aiCandidates,
  };
}

/**
 * Converts AI verdicts from `/api/study/verify-topic-questions` into reviewable `TopicAuditProposal` rows,
 * skipping locked questions and ignoring verdicts that keep the exact same valid topic.
 */
export function buildPhase2AiAuditProposals(
  batchQuestions: readonly StudyQuestion[],
  verdicts: readonly TopicVerificationVerdict[]
): TopicAuditProposal[] {
  const byId = new Map<string, TopicVerificationVerdict>();
  for (const v of verdicts) {
    if (v && typeof v.id === 'string') byId.set(v.id, v);
  }

  const proposals: TopicAuditProposal[] = [];

  for (const q of batchQuestions) {
    if (q.topicLocked === true) continue;
    const verdict = byId.get(q.id);
    if (!verdict) continue;

    const currentTopicNum = resolveQuestionTopicNumber(q);
    const proposedBloque: StudyQuestionBlock =
      verdict.bloque === 'INGLES' || verdict.bloque === 'PSICOTECNICOS'
        ? verdict.bloque
        : 'TEORIA';

    let proposedTopicNum = -1;
    let confidence: 'high' | 'low' = verdict.confidence === 'low' ? 'low' : 'high';
    if (proposedBloque === 'TEORIA') {
      const candidate =
        typeof verdict.topicNumber === 'number'
          ? verdict.topicNumber
          : typeof verdict.tema === 'number'
            ? verdict.tema
            : null;
      const isValid =
        candidate !== null &&
        Number.isInteger(candidate) &&
        candidate >= 1 &&
        candidate <= 45;
      if (confidence === 'low' || !isValid) {
        proposedTopicNum = UNCLASSIFIED_TOPIC_NUMBER;
        confidence = 'low';
      } else {
        proposedTopicNum = candidate;
      }
    }

    const changed =
      proposedBloque !== q.bloque ||
      (proposedBloque === 'TEORIA' && proposedTopicNum !== currentTopicNum);

    if (!changed) continue;

    const reasonText =
      (typeof verdict.reason === 'string' && verdict.reason.trim()) ||
      (typeof verdict.motivo === 'string' && verdict.motivo.trim()) ||
      (proposedTopicNum === 0
        ? 'Confianza baja IA → mover a Sin clasificar (0)'
        : `Clasificación IA → Tema ${proposedTopicNum}`);

    proposals.push({
      questionId: q.id,
      enunciado: q.enunciado,
      currentBloque: q.bloque,
      currentTopicNumber: currentTopicNum,
      proposedBloque,
      proposedTopicNumber: proposedTopicNum,
      confidence,
      reason: reasonText.slice(0, 140),
      source: 'ai',
      selected: true,
    });
  }

  return proposals;
}

/**
 * Applies ONLY user-selected proposals onto `questions`, preserving each question's `id`
 * so stats, wrongMap, favMap, and history remain 100% intact. Never mutates locked questions.
 */
export function applySelectedTopicAuditProposals(
  questions: readonly StudyQuestion[],
  proposals: readonly TopicAuditProposal[]
): {
  updatedQuestions: StudyQuestion[];
  nextBank: StudyQuestion[];
} {
  const selectedById = new Map<string, TopicAuditProposal>();
  for (const p of proposals) {
    if (p.selected) {
      selectedById.set(p.questionId, p);
    }
  }

  if (selectedById.size === 0) {
    return { updatedQuestions: [], nextBank: questions.slice() };
  }

  const updatedQuestions: StudyQuestion[] = [];
  const nextBank = questions.map((q) => {
    if (q.topicLocked === true) return q;
    const prop = selectedById.get(q.id);
    if (!prop) return q;

    const nextBloque = prop.proposedBloque;
    const nextTema =
      nextBloque === 'TEORIA'
        ? Math.max(0, Math.min(45, Math.round(prop.proposedTopicNumber)))
        : null;
    const nextTopicNumber = nextBloque === 'TEORIA' ? (nextTema ?? 0) : 0;
    const nextTopicName =
      nextBloque === 'INGLES'
        ? 'Inglés'
        : nextBloque === 'PSICOTECNICOS'
          ? 'Psicotécnicos'
          : getCanonicalTopicName(nextTopicNumber);

    const updated: StudyQuestion = {
      ...q,
      bloque: nextBloque,
      tema: nextTema,
      topicNumber: nextTopicNumber,
      topicName: nextTopicName,
      topicVerifiedVersion: CURRENT_TOPIC_AUDIT_VERSION,
    };
    updatedQuestions.push(updated);
    return updated;
  });

  return { updatedQuestions, nextBank };
}
