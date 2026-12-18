import {
  CURRENT_TOPIC_AUDIT_VERSION,
  type StudyQuestion,
  type StudyQuestionBlock,
} from '../types/study';
import { normalizeMatchText } from './studyQuestionV2';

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
 * - Distinguishes closely related pairs (T10 vs T11 Extranjería, T2 vs T3 CE, T5 vs T6 AGE/TREBEP,
 *   T7 vs T8 vs T9 Interior/DGP/LO 2/1986, T16–T20 Penal, T21 LECrim vs T1 Civil, T24 vs T25 PRL).
 * - Only triggers automatic local reassignment when the evidence for `bestTema` is unmistakable
 *   and clearly beats the currently stored `tema`. Ambiguous items are flagged as `suspect` so
 *   the Gemini pre-test / background topic verifier confirms them cleanly.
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
    { pattern: /\bconsejo\s+general\s+del\s+poder\s+judicial\b|\bcgpj\b|\bfiscal\s+general\s+del\s+estado\b|\bministerio\s+fiscal\b|\breforma\s+constitucional\b|\bprocedimiento\s+agravado\b/, weight: 10, label: 'Poder Judicial / Reforma CE' },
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
    { pattern: /\brd\s*207\/2024\b|\breal\s+decreto\s+207\/2024\b|\brd\s*734\/2020\b/, weight: 13, label: 'RD 207/2024 Ministerio Interior' },
    { pattern: /\bministerio\s+del\s+interior\b|\bsecretaria\s+de\s+estado\s+de\s+seguridad\b|\bsubsecretaria\s+del\s+interior\b/, weight: 10, label: 'Ministerio del Interior / SES' },
    { pattern: /\bcitco\b|\bcentro\s+de\s+inteligencia\s+contra\s+el\s+terrorismo\b|\bdireccion\s+general\s+de\s+(?:relaciones\s+internacionales\s+y\s+extranjeria|trafico|proteccion\s+civil|apoyo\s+a\s+victimas|coordinacion\s+y\s+estudios)\b|\bsecretaria\s+general\s+de\s+instituciones\s+penitenciarias\b/, weight: 11, label: 'Órganos del Ministerio del Interior' },
  ],
  8: [
    { pattern: /\blo\s*9\/2015\b|\bley\s+organica\s+9\/2015\b|\blo\s*4\/2010\b|\bley\s+organica\s+4\/2010\b|\borden\s+int\/859\/2023\b/, weight: 13, label: 'LO 9/2015 / LO 4/2010 / Orden INT/859/2023' },
    { pattern: /\bdireccion\s+general\s+de\s+la\s+policia\b|\bregimen\s+disciplinario\s+del\s+cuerpo\s+nacional\s+de\s+policia\b|\bregimen\s+de\s+personal\s+de\s+la\s+policia\s+nacional\b|\bpolicia\s+nacional\b.*\bexpediente\s+disciplinario\b|\bexpediente\s+disciplinario\b.*\bpolicia\s+nacional\b/, weight: 12, label: 'DGP / Personal / Disciplinario PN' },
    { pattern: /\bcomisaria\s+general\s+de\b|\bdivision\s+de\s+(?:formacion|personal|cooperacion|documentacion|operaciones)\b|\bjefatura\s+superior\s+de\s+policia\b|\bconsejo\s+de\s+policia\b|\bsegunda\s+actividad\b|\bescala\s+(?:superior|ejecutiva|de\s+subinspeccion|basica)\b|\bdirector\s+adjunto\s+operativo\b|\bgeo\b.*\bpolicia\b/, weight: 10, label: 'Estructura DGP' },
  ],
  9: [
    { pattern: /\blo\s*2\/1986\b|\bley\s+organica\s+2\/1986\b|\bfuerzas\s+y\s+cuerpos\s+de\s+seguridad\b/, weight: 12, label: 'LO 2/1986 FCS' },
    { pattern: /\bprincipios\s+basicos\s+de\s+actuacion\b|\bcongruencia,?\s+oportunidad\s+y\s+proporcionalidad\b|\bjunta\s+local\s+de\s+seguridad\b|\bconsejo\s+de\s+politica\s+de\s+seguridad\b|\bpolicia\s+autonomica\b|\bpolicias?\s+locales?\b.*\b(?:funciones|competencias)\b/, weight: 10, label: 'FCS / Principios / Policías' },
  ],
  10: [
    { pattern: /\brd\s*240\/2007\b|\breal\s+decreto\s+240\/2007\b|\bcertificado\s+de\s+registro\s+de\s+ciudadano\s+de\s+la\s+union\b|\btarjeta\s+de\s+residencia\s+(?:de\s+familiar|permanente)\b|\bciudadanos?\s+de\s+la\s+(?:union|ue)\b.*\b(?:residencia|circulacion|familiar|pareja|tarjeta|certificado)\b|\bparejas?\s+de\s+hecho\s+de\s+ciudadanos\s+de\s+la\s+ue\b/, weight: 13, label: 'RD 240/2007 Ciudadanos UE' },
    { pattern: /\brd\s*1155\/2024\b|\brd\s*557\/2011\b|\blo\s*4\/2000\b|\bloex\b|\bley\s+organica\s+4\/2000\b|\bextranjeria\b/, weight: 8, label: 'LO 4/2000 / RD 1155/2024 Extranjería' },
    { pattern: /\bestancia\s+(?:de\s+corta\s+duracion|en\s+espana)\b|\bresidencia\s+(?:temporal|de\s+larga\s+duracion|no\s+lucrativa|permanente\s+en\s+espana)\b|\breagrupacion\s+familiar\b|\barraigo\s+(?:social|laboral|familiar|socioformativo|de\s+segunda\s+oportunidad)\b|\bvisado\s+de\s+(?:transito|estancia|residencia)\b|\bautorizacion\s+de\s+(?:residencia|trabajo)\b|\btarjeta\s+de\s+identidad\s+de\s+extranjero\b|\bextranjero\s+indocumentado\b|\bmenores?\s+extranjeros?\s+no\s+acompanados\b|\bmena\b|\brepatriacion\s+de\s+(?:un\s+)?menor\b/, weight: 11, label: 'Extranjería I (entrada/estancia/residencia/trabajo)' },
    { pattern: /\bart(?:iculo|\.)\s*(?:[1-9]|[1-4]\d)\b.*\b(?:lo\s*4\/2000|loex|extranjeria|extranjeros)\b|\b(?:lo\s*4\/2000|loex|extranjeria)\b.*\bart(?:iculo|\.)\s*(?:[1-9]|[1-4]\d)\b/, weight: 12, label: 'LO 4/2000 arts. 1-49' },
  ],
  11: [
    { pattern: /\b(?:expulsion|procedimiento\s+(?:preferente|ordinario|simplificado))\b.*\b(?:extranjer|lo\s*4\/2000|loex|territorio\s+nacional|cumplimiento\s+voluntario|prohibicion\s+de\s+entrada)\b/, weight: 13, label: 'Expulsión / procedimiento sancionador extranjería' },
    { pattern: /\bcentro\s+de\s+internamiento\s+de\s+extranjeros\b|\bcie\b.*\b(?:internamiento|extranjer|60\s+dias|juez\s+de\s+instruccion)\b/, weight: 13, label: 'CIE Extranjería' },
    { pattern: /\binfraccion(?:es)?\s+(?:leves?|graves?|muy\s+graves?)\b.*\b(?:extranjer|lo\s*4\/2000|loex)\b|\b(?:extranjer|lo\s*4\/2000|loex)\b.*\b(?:infraccion|sancion|multa|expulsion|prescripcion|devolucion|retorno)\b/, weight: 13, label: 'Régimen sancionador extranjería' },
    { pattern: /\bart(?:iculo|\.)\s*(?:5[0-9]|6[0-6])\b.*\b(?:lo\s*4\/2000|loex|extranjeria|extranjeros)\b|\b(?:lo\s*4\/2000|loex|extranjeria)\b.*\bart(?:iculo|\.)\s*(?:5[0-9]|6[0-6])\b/, weight: 13, label: 'LO 4/2000 arts. 50-66' },
    { pattern: /\bplazo\s+de\s+cumplimiento\s+voluntario\b|\bprohibicion\s+de\s+entrada\b.*\b(?:anos|expulsion)\b|\borden\s+de\s+expulsion\b/, weight: 12, label: 'Plazo cumplimiento voluntario / expulsión' },
  ],
  12: [
    { pattern: /\bley\s*12\/2009\b|\bproteccion\s+internacional\b|\bderecho\s+de\s+asilo\b|\bproteccion\s+subsidiaria\b|\brefugiado\b|\boar\b|\boficina\s+de\s+asilo\s+y\s+refugio\b|\bciar\b|\bacnur\b|\bapatrida\b|\bprincipio\s+de\s+no\s+devolucion\b|\bnon[\s-]refoulement\b/, weight: 13, label: 'Asilo y Protección Internacional' },
  ],
  13: [
    { pattern: /\bley\s*5\/2014\b|\brd\s*2364\/1994\b|\bseguridad\s+privada\b|\bvigilante(?:s)?\s+de\s+seguridad\b|\bescolta\s+privado\b|\bdetective\s+privado\b|\bguarda\s+rural\b|\bjefe\s+de\s+seguridad\b|\bdirector\s+de\s+seguridad\b|\bcentral\s+receptora\s+de\s+alarmas\b/, weight: 13, label: 'Seguridad Privada' },
  ],
  14: [
    { pattern: /\blo\s*4\/2015\b|\bley\s+organica\s+4\/2015\b|\bproteccion\s+de\s+la\s+seguridad\s+ciudadana\b|\bseguridad\s+ciudadana\b/, weight: 12, label: 'LO 4/2015 Seguridad Ciudadana' },
    { pattern: /\bidentificacion\s+de\s+personas\b.*\b(?:6\s+horas|dependencias\s+policiales)\b|\bregistro\s+corporal\s+externo\b|\bdni\b.*\b(?:obligatorio|validez|extravio)\b|\bpasaporte\b.*\b(?:validez|expedicion)\b/, weight: 10, label: 'Identificación / DNI / Seguridad Ciudadana' },
  ],
  15: [
    { pattern: /\bley\s*8\/2011\b|\brd\s*704\/2011\b|\binfraestructuras?\s+criticas?\b|\bcnpic\b|\boperador\s+critico\b|\bplan\s+nacional\s+de\s+proteccion\s+de\s+infraestructuras\b|\bplan\s+de\s+seguridad\s+del\s+operador\b|\bplan\s+de\s+proteccion\s+especifico\b/, weight: 13, label: 'Infraestructuras Críticas' },
  ],
  16: [
    { pattern: /\bcircunstancia(?:s)?\s+(?:agravante|atenuante|eximente|mixta)\b|\breincidencia\b|\balevosia\b|\bensoñamiento\b|\bensanamiento\b|\barrebato\b|\bobcecacion\b|\bmiedo\s+insuperable\b|\bestado\s+de\s+necesidad\b|\blegitima\s+defensa\b/, weight: 12, label: 'Circunstancias modificativas CP' },
    { pattern: /\bdolo\s+(?:directo|eventual)\b|\bimprudencia\s+(?:grave|menos\s+grave)\b|\btentativa\s+(?:acabada|inacabada)\b|\bconspiracion\b|\bproposicion\b|\bprovocacion\b|\binductor\b|\bcooperador\s+necesario\b|\bcomplice\b|\berror\s+de\s+(?:tipo|prohibicion)\b|\bretroactividad\s+en\s+las\s+leyes\s+penales\b|\bley(?:es)?\s+penal(?:es)?\s+mas\s+favorable\b|\bcodigo\s+penal\s+vigente\b/, weight: 12, label: 'Teoría del delito / Ley penal CP Libro I' },
    { pattern: /\bpena\s+(?:grave|menos\s+grave|leve|privativa\s+de\s+libertad|de\s+prision\s+permanente)\b|\bconcurso\s+(?:real|ideal|medial)\s+de\s+delitos\b|\bdelito\s+continuado\b|\bprescripcion\s+de\s+(?:los\s+delitos|las\s+penas)\b|\bresponsabilidad\s+penal\s+de\s+las\s+personas\s+juridicas\b|\bart(?:iculo|\.)\s*(?:[1-9]|[1-9]\d|1[0-3]\d)\b.*\b(?:cp|codigo\s+penal)\b/, weight: 12, label: 'CP Libro I (arts. 1-137)' },
  ],
  17: [
    { pattern: /\bhomicidio\b|\basesinato\b|\binduccion\s+al\s+suicidio\b|\bcooperacion\s+al\s+suicidio\b|\baborto\b|\blesiones\s+al\s+feto\b|\bdelito\s+de\s+lesiones\b|\brina\s+tumultuaria\b|\bdetencion\s+ilegal\b|\bsecuestro\b|\bamenazas\b|\bcoacciones\b|\bmatrimonio\s+forzado\b|\bacecho\b|\bstalking\b|\btrata\s+de\s+seres\s+humanos\b|\btortura\b.*\bcodigo\s+penal\b/, weight: 12, label: 'CP II (Homicidio, lesiones, libertad)' },
    { pattern: /\b(?:reo\s+de\s+violacion|delito\s+de\s+(?:violacion|agresion\s+sexual|acoso\s+sexual|abuso\s+sexual|exhibicionismo|prostitucion)|descubrimiento\s+y\s+revelacion\s+de\s+secretos|allanamiento\s+de\s+morada|calumnia\b.*\binjuria\b|omision\s+del\s+deber\s+de\s+socorro)\b/, weight: 12, label: 'CP II (Libertad sexual, intimidad, honor)' },
    { pattern: /\bart(?:iculo|\.)\s*(?:13[89]|1[4-9]\d|2[0-2]\d)\b.*\b(?:cp|codigo\s+penal)\b/, weight: 11, label: 'CP arts. 138-229' },
  ],
  18: [
    { pattern: /\bhurto\b|\brobo\s+con\s+(?:fuerza|violencia|intimidacion)\b|\bescalamiento\b|\bllaves\s+falsas\b|\bextorsion\b|\brobo\s+y\s+hurto\s+de\s+uso\s+de\s+vehiculos\b|\busurpacion\b|\bestafa\b(?!\s+informatica)|\bapropiacion\s+indebida\b|\badministracion\s+desleal\b|\breceptacion\b|\bblanqueo\s+de\s+capitales\b|\bdelito\s+de\s+danos\b(?!\s+informaticos)/, weight: 12, label: 'CP III (Patrimonio)' },
    { pattern: /\bart(?:iculo|\.)\s*(?:23[4-9]|2[45]\d|26[0-7])\b.*\b(?:cp|codigo\s+penal)\b/, weight: 11, label: 'CP arts. 234-267' },
  ],
  19: [
    { pattern: /\bdelito(?:s)?\s+contra\s+el\s+orden\s+publico\b|\batentado\s+contra\s+la\s+autoridad\b|\bresistencia\s+y\s+desobediencia\b|\bdesordenes\s+publicos\b|\btenencia\s+ilicita\s+de\s+armas\b|\borganizacion\s+criminal\b|\bgrupo\s+criminal\b|\bdelitos\s+de\s+terrorismo\b/, weight: 12, label: 'CP IV (Orden público y atentado)' },
    { pattern: /\bart(?:iculo|\.)\s*(?:54[4-9]|55\d|56[0-2])\b.*\b(?:cp|codigo\s+penal)\b/, weight: 12, label: 'CP arts. 544-562' },
  ],
  20: [
    { pattern: /\bdelitos?\s+informaticos?\b|\bcibercriminalidad\b.*\bcodigo\s+penal\b|\bart(?:iculo|\.)\s*(?:197\s*bis|197\s*ter|248\.2|264(?:\s*(?:bis|ter|quater))?)\b|\b(?:danos\s+informaticos|estafa\s+informatica|acceso\s+ilicito\s+a\s+sistemas\s+informaticos|interceptacion\s+de\s+datos\s+informaticos)\b/, weight: 13, label: 'Delitos Informáticos CP' },
  ],
  21: [
    { pattern: /\blecrim\b|\bley\s+de\s+enjuiciamiento\s+criminal\b|\blo\s*6\/1984\b|\bhabeas\s+corpus\b|\binstruccion\s+(?:de\s+la\s+)?ses\s*1\/2024\b/, weight: 13, label: 'LECrim / Habeas Corpus / Inst. SES 1/2024' },
    { pattern: /\b(?:detener\s+por\s+delitos\s+leves|derechos?\s+del\s+detenido|persona\s+detenida|plazo\s+de\s+detencion|72\s+horas|detencion\s+incomunicada|asistencia\s+letrada)\b/, weight: 12, label: 'Detención y derechos del detenido' },
    { pattern: /\b(?:obligacion\s+(?:de|a)\s+denunciar|no\s+obligacion\s+a\s+denunciar|denuncia\s+y\s+querella|querella|atestado\s+policial|policia\s+judicial|entrada\s+y\s+registro|agente\s+encubierto|entrega\s+vigilada|comunica\s+a\s+un\s+organo\s+judicial\s+la\s+existencia\s+de\s+unos\s+hechos)\b/, weight: 11, label: 'Denuncia / querella / diligencias LECrim' },
  ],
  22: [
    { pattern: /\bley\s*4\/2015\b(?!.*seguridad\s+ciudadana)|\bestatuto\s+de\s+la\s+victima\b|\bvictima\s+directa\b|\bvictima\s+indirecta\b|\boficinas?\s+de\s+asistencia\s+a\s+las\s+victimas\b|\bjusticia\s+restaurativa\b/, weight: 13, label: 'Estatuto de la Víctima Ley 4/2015' },
  ],
  23: [
    { pattern: /\blo\s*1\/2004\b|\bley\s+organica\s+1\/2004\b|\bviolencia\s+de\s+genero\b|\bviogen\b|\borden\s+de\s+proteccion\b|\bjuzgados?\s+de\s+violencia\s+sobre\s+la\s+mujer\b|\blo\s*3\/2007\b|\bley\s*4\/2023\b|\bvaloracion\s+policial\s+del\s+riesgo\b|\bvpr\b|\bvper\b|\binst\.?\s*ses\s*1\/2025\b/, weight: 13, label: 'Violencia de Género / Igualdad / VioGén' },
  ],
  24: [
    { pattern: /\bley\s*31\/1995\b|\blprl\b|\brd\s*39\/1997\b|\breal\s+decreto\s+39\/1997\b|\breglamento\s+de\s+los\s+servicios\s+de\s+prevencion\b|\bprevencion\s+de\s+riesgos\s+laborales\b(?!.*(?:policia\s+nacional|rd\s*2\/2006|vial|trafico|conduccion))/, weight: 12, label: 'PRL Ley 31/1995 / RD 39/1997' },
    { pattern: /\bdelegados?\s+de\s+prevencion\b|\bcomite\s+de\s+seguridad\s+y\s+salud\b|\bevaluacion\s+de\s+riesgos\b|\bequipo\s+de\s+proteccion\s+individual\b|\binsst\b|\briesgo\s+grave\s+e\s+inminente\b|\baccidente\s+de\s+trabajo\b|\benfermedad\s+profesional\b/, weight: 11, label: 'Conceptos PRL Ley 31/1995' },
  ],
  25: [
    { pattern: /\brd\s*2\/2006\b|\breal\s+decreto\s+2\/2006\b|\brd\s*67\/2010\b|\breal\s+decreto\s+67\/2010\b|\bcomision\s+de\s+seguridad\s+y\s+salud\s+laboral\s+policial\b|\bprl\s+en\s+la\s+policia\s+nacional\b|\bprevencion\s+de\s+riesgos\s+laborales\s+en\s+la\s+actividad\s+de\s+los\s+funcionarios\s+del\s+cuerpo\s+nacional\s+de\s+policia\b/, weight: 14, label: 'PRL Policía Nacional RD 2/2006 y RD 67/2010' },
  ],
  26: [
    { pattern: /\brgpd\b|\breglamento\s*\(ue\)\s*2016\/679\b|\blo\s*3\/2018\b|\blopdgdd\b|\blo\s*7\/2021\b|\bproteccion\s+de\s+datos\b|\baepd\b|\bagencia\s+espanola\s+de\s+proteccion\s+de\s+datos\b|\bdelegado\s+de\s+proteccion\s+de\s+datos\b|\bresponsable\s+del\s+tratamiento\b|\bencargado\s+del\s+tratamiento\b|\bbrecha\s+de\s+seguridad\b.*\bdatos\b/, weight: 13, label: 'Protección de Datos RGPD / LO 3/2018 / LO 7/2021' },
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
    { pattern: /\bdesarrollo\s+sostenible\b|\bagenda\s+2030\b|\bods\b|\bobjetivos\s+de\s+desarrollo\s+sostenible\b|\binforme\s+brundtland\b|\bprotocolo\s+de\s+kioto\b|\bacuerdo\s+de\s+paris\b|\bcumbre\s+de\s+rio\b|\bhuella\s+(?:ecologica|de\s+carbono)\b|\befecto\s+invernadero\b|\beconomia\s+circular\b|\bbiodiversidad\b|\bcambio\s+climatico\b/, weight: 13, label: 'Desarrollo Sostenible y Agenda 2030' },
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
    { pattern: /\bvehiculo(?:s)?\s+prioritario(?:s)?\b|\bsenal\s+v[\s-]?1\b|\brd\s*1428\/2003\b|\brdl\s*6\/2015\b|\breglamento\s+general\s+de\s+circulacion\b|\breglamento\s+general\s+de\s+vehiculos\b|\bservicio\s+urgente\b|\baparato\s+emisor\s+de\s+senales\s+luminosas\b|\bprioridad\s+de\s+paso\b.*\b(?:prioritario|urgente|policia)\b|\bart(?:iculo|\.)\s*(?:67|68|69|70)\b.*\b(?:rgc|1428\/2003|circulacion)\b/, weight: 13, label: 'Vehículo Prioritario y Señal V-1' },
  ],
  44: [
    { pattern: /\bseguridad\s+(?:activa|pasiva)\b.*\b(?:vehiculo|conduccion|coche|abs|esp|airbag)\b|\b(?:adas|abs|esp|ebs|bas|asr|airbag|cinturon\s+de\s+seguridad|reposacabezas|aquaplaning|subviraje|sobreviraje|distancia\s+de\s+(?:frenado|reaccion|detencion)|conduccion\s+(?:defensiva|evasiva|policial|en\s+condiciones\s+adversas)|transferencia\s+de\s+masas)\b/, weight: 13, label: 'Seguridad en la Conducción y ADAS' },
  ],
  45: [
    { pattern: /\bprl\s+en\s+seguridad\s+vial\b|\bseguridad\s+vial\s+laboral\b|\baccidente\s+in\s+itinere\b|\baccidente\s+en\s+mision\b|\bfactor\s+(?:humano|via|vehiculo)\b.*\b(?:vial|accidente|trafico|conduccion)\b|\bfatiga\s+al\s+volante\b|\bsomnolencia\b.*\bconduccion\b|\balcoholemia\b.*\b(?:tasa|conductor|novel|profesional)\b|\bplan\s+de\s+movilidad\s+vial\b|\btrinomio\s+de\s+la\s+seguridad\s+vial\b/, weight: 12, label: 'PRL en Seguridad Vial' },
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

export function isTopicVerified(q: Pick<StudyQuestion, 'topicVerifiedVersion'>): boolean {
  return q.topicVerifiedVersion === CURRENT_TOPIC_AUDIT_VERSION;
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
  q: Pick<StudyQuestion, 'bloque' | 'tema' | 'enunciado' | 'opciones' | 'retroalimentacion' | 'ref'>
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
      // Matches in the stem carry full weight; matches only in options/retro carry slightly lower weight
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

  // Disambiguation refinements for high-overlap pairs:
  // 1) Extranjería T11 (sanciones/expulsión/CIE) vs T10 (estancia/residencia/RD 240/2007):
  //    T10 matches generic "LO 4/2000" / "extranjería", so when T11 has a strong sanction/expulsion signal
  //    (>= 10), penalize T10 generic LO 4/2000 overlap unless RD 240/2007 is explicitly present.
  const t10 = scores.get(10);
  const t11 = scores.get(11);
  if (t11 && t11.score >= 10 && t10 && !/\brd\s*240\/2007\b/.test(fullText)) {
    const reduced = Math.max(0, Number((t10.score - 10).toFixed(2)));
    if (reduced <= 0) scores.delete(10);
    else scores.set(10, { score: reduced, labels: t10.labels });
  }

  // 2) PRL Policía Nacional (T25: RD 2/2006 / RD 67/2010) overrides general PRL (T24)
  const t24 = scores.get(24);
  const t25 = scores.get(25);
  if (t25 && t25.score >= 11 && t24) {
    const reduced = Math.max(0, Number((t24.score - 9).toFixed(2)));
    if (reduced <= 0) scores.delete(24);
    else scores.set(24, { score: reduced, labels: t24.labels });
  }

  // 3) Delitos informáticos CP (T20) vs Ciberdelincuencia técnica (T41) / Patrimonio (T18)
  const t20 = scores.get(20);
  const t18 = scores.get(18);
  if (t20 && t20.score >= 11 && t18 && /\b(?:informatic|197\s*bis|264|248\.2)\b/.test(fullText)) {
    const reduced = Math.max(0, Number((t18.score - 10).toFixed(2)));
    if (reduced <= 0) scores.delete(18);
    else scores.set(18, { score: reduced, labels: t18.labels });
  }

  // 4) Delitos de odio art. 510 CP (T30) overrides general Penal (T16)
  const t30 = scores.get(30);
  const t16 = scores.get(16);
  if (t30 && t30.score >= 11 && t16) {
    const reduced = Math.max(0, Number((t16.score - 8).toFixed(2)));
    if (reduced <= 0) scores.delete(16);
    else scores.set(16, { score: reduced, labels: t16.labels });
  }

  // Rank candidates
  const ranked = Array.from(scores.entries()).sort((a, b) => b[1].score - a[1].score);
  const best = ranked[0] ?? null;
  const second = ranked[1] ?? null;

  const currentTema = typeof q.tema === 'number' && q.tema >= 1 && q.tema <= 45 ? q.tema : null;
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

  // Also reassign when bestScore is overwhelming (>= 15) and at least double currentScore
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

export interface LocalBankReclassificationResult {
  nextQuestions: StudyQuestion[];
  changedQuestions: StudyQuestion[];
  movedCount: number;
  /** Number of questions verified strictly as matching their current topic with high local confidence */
  locallyConfirmedCount: number;
  movedFromCounts: Record<number, number>;
  movedToCounts: Record<number, number>;
}

/**
 * Runs instant deterministic topic reclassification across the entire question bank (< 50ms for 5,000 Qs).
 * - Never overwrites questions already verified by AI/user with `CURRENT_TOPIC_AUDIT_VERSION`
 *   unless `forceAll` is explicitly true.
 * - Moves clearly misclassified questions immediately to their true official `tema` (1..45) or `INGLES`.
 * - Stamps `topicVerifiedVersion` ONLY when high-confidence unambiguous evidence confirms the topic
 *   (so ambiguous/generic questions remain eligible for Gemini pre-test & background verification).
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
    if (!forceAll && isTopicVerified(q)) {
      nextQuestions.push(q);
      continue;
    }

    const res = classifyQuestionTopicLocally(q);

    if (res.shouldReassign) {
      const updated: StudyQuestion = {
        ...q,
        bloque: res.bestBloque,
        tema: res.bestBloque === 'TEORIA' ? res.bestTema : null,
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

    // If current topic is strongly confirmed with zero conflicting topics, stamp verified locally
    if (
      res.confidence === 'high' &&
      res.bestBloque === q.bloque &&
      res.bestTema === q.tema &&
      res.currentScore >= 12 &&
      res.secondBestScore <= 4
    ) {
      const stamped: StudyQuestion = {
        ...q,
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
 * Picks unverified questions to send to `/api/study/verify-topic-questions`,
 * prioritizing:
 * 1) Suspect questions inside `priorityTemas` (questions with zero local evidence for their tagged topic)
 * 2) Other unverified questions inside `priorityTemas`
 * 3) If `restrictToPriorityTemas` is false, remaining unverified questions across the whole bank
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
  const safeSize = Math.max(1, Math.min(40, Math.round(options.batchSize ?? 25)));
  const prioritySet = new Set(options.priorityTemas ?? []);
  const restrict = Boolean(options.restrictToPriorityTemas);
  const skip = options.skipIds;

  const tier1SuspectPriority: StudyQuestion[] = [];
  const tier2UnverifiedPriority: StudyQuestion[] = [];
  const tier3SuspectOther: StudyQuestion[] = [];
  const tier4UnverifiedOther: StudyQuestion[] = [];

  for (const q of bank) {
    if (isTopicVerified(q)) continue;
    if (skip && skip.has(q.id)) continue;
    if (q.bloque === 'PSICOTECNICOS') continue;

    const inPriority = prioritySet.size > 0 && q.tema !== null && prioritySet.has(q.tema);
    if (restrict && !inPriority) continue;

    const cls = classifyQuestionTopicLocally(q);
    if (inPriority) {
      if (cls.isSuspectForCurrentTema) tier1SuspectPriority.push(q);
      else tier2UnverifiedPriority.push(q);
    } else {
      if (cls.isSuspectForCurrentTema) tier3SuspectOther.push(q);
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
  tema: number | null;
  motivo?: string;
}

/**
 * Applies verified topic verdicts returned by `/api/study/verify-topic-questions`
 * into the question bank, stamping `topicVerifiedVersion` and counting moved questions.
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
    const verdict = byId.get(q.id);
    if (!verdict) continue;

    const nextBloque: StudyQuestionBlock =
      verdict.bloque === 'INGLES' || verdict.bloque === 'PSICOTECNICOS'
        ? verdict.bloque
        : 'TEORIA';
    const nextTema: number | null =
      nextBloque === 'TEORIA'
        ? typeof verdict.tema === 'number' &&
          Number.isInteger(verdict.tema) &&
          verdict.tema >= 1 &&
          verdict.tema <= 45
          ? verdict.tema
          : q.tema ?? 1
        : null;

    const moved = nextBloque !== q.bloque || nextTema !== q.tema;
    if (moved) movedCount += 1;
    else confirmedCount += 1;

    updates.push({
      ...q,
      bloque: nextBloque,
      tema: nextTema,
      topicVerifiedVersion: CURRENT_TOPIC_AUDIT_VERSION,
    });
  }

  return { updates, movedCount, confirmedCount };
}
