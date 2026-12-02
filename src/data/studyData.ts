import type { StudyBlockId, StudyQuestion, TemarioItem } from "../types/study";

export const DEFAULT_CUTOFF = 7.05;

export const BLOQUE_INFO: Record<
  StudyBlockId,
  { name: string; short: string; range: string; weight: number }
> = {
  A: { name: "Bloque A · Ciencias Jurídicas", short: "Jurídicas", range: "Temas 1 – 26", weight: 0.6 },
  B: { name: "Bloque B · Ciencias Sociales", short: "Sociales", range: "Temas 27 – 37", weight: 0.2 },
  C: { name: "Bloque C · Técnico-Científicas", short: "Técnicas", range: "Temas 38 – 45", weight: 0.2 },
};

export const TEMARIO: TemarioItem[] = [
  {
    "num": 1,
    "bloque": "A",
    "titulo": "El Derecho. Norma jurídica, nacionalidad y vecindad civil",
    "norm": "Código Civil (Arts. 1-28)"
  },
  {
    "num": 2,
    "bloque": "A",
    "titulo": "La Constitución Española (I): Principios, Derechos y Deberes",
    "norm": "CE 1978 (T. Preliminar y T. I)"
  },
  {
    "num": 3,
    "bloque": "A",
    "titulo": "La Constitución Española (II): Corona, Cortes, Gobierno y TC",
    "norm": "CE 1978 (Títulos II-X)"
  },
  {
    "num": 4,
    "bloque": "A",
    "titulo": "La Unión Europea: Instituciones, Fuentes y Espacio Schengen",
    "norm": "TUE, TFUE, Schengen"
  },
  {
    "num": 5,
    "bloque": "A",
    "titulo": "La Administración General del Estado (AGE)",
    "norm": "Ley 40/2015 y Ley 39/2015"
  },
  {
    "num": 6,
    "bloque": "A",
    "titulo": "Los Funcionarios Públicos: Clases, Derechos y Situaciones",
    "norm": "RDL 5/2015 (TREBEP)"
  },
  {
    "num": 7,
    "bloque": "A",
    "titulo": "El Ministerio del Interior: Estructura Orgánica y SES",
    "norm": "RD 207/2024"
  },
  {
    "num": 8,
    "bloque": "A",
    "titulo": "La Dirección General de la Policía: Estructura y Personal",
    "norm": "LO 9/2015, LO 4/2010, Orden INT/859/2023"
  },
  {
    "num": 9,
    "bloque": "A",
    "titulo": "Ley Orgánica 2/1986 de Fuerzas y Cuerpos de Seguridad",
    "norm": "LO 2/1986"
  },
  {
    "num": 10,
    "bloque": "A",
    "titulo": "Entrada, libre circulación y residencia ciudadanos UE y Extranjería I",
    "norm": "RD 240/2007, LO 4/2000, RD 1155/2024"
  },
  {
    "num": 11,
    "bloque": "A",
    "titulo": "Infracciones en materia de extranjería y régimen sancionador",
    "norm": "LO 4/2000 y RD 1155/2024"
  },
  {
    "num": 12,
    "bloque": "A",
    "titulo": "La Protección Internacional: Asilo y Protección Subsidiaria",
    "norm": "Ley 12/2009"
  },
  {
    "num": 13,
    "bloque": "A",
    "titulo": "Disposiciones generales en Seguridad Privada",
    "norm": "Ley 5/2014 y RD 2364/1994"
  },
  {
    "num": 14,
    "bloque": "A",
    "titulo": "Ley Orgánica 4/2015 de Protección de la Seguridad Ciudadana",
    "norm": "LO 4/2015"
  },
  {
    "num": 15,
    "bloque": "A",
    "titulo": "Medidas para la protección de Infraestructuras Críticas",
    "norm": "Ley 8/2011 y RD 704/2011"
  },
  {
    "num": 16,
    "bloque": "A",
    "titulo": "Derecho Penal (I): Principios, Infracción, Dolo y Circunstancias",
    "norm": "Código Penal (Libro I)"
  },
  {
    "num": 17,
    "bloque": "A",
    "titulo": "Derecho Penal (II): Homicidio, Lesiones y Libertad",
    "norm": "CP (Arts. 138-177)"
  },
  {
    "num": 18,
    "bloque": "A",
    "titulo": "Derecho Penal (III): Patrimonio y Orden Socioeconómico",
    "norm": "CP (Arts. 234-267)"
  },
  {
    "num": 19,
    "bloque": "A",
    "titulo": "Derecho Penal (IV): Orden Público y Atentado",
    "norm": "CP (Arts. 544-562)"
  },
  {
    "num": 20,
    "bloque": "A",
    "titulo": "Delitos Informáticos y Cibercriminalidad en el CP",
    "norm": "CP (Arts. 197 bis, 248, 264)"
  },
  {
    "num": 21,
    "bloque": "A",
    "titulo": "Derecho Procesal Penal: Detención, Habeas Corpus y Registro",
    "norm": "LECrim, LO 6/1984, Inst. SES 1/2024"
  },
  {
    "num": 22,
    "bloque": "A",
    "titulo": "Estatuto de la Víctima del Delito",
    "norm": "Ley 4/2015"
  },
  {
    "num": 23,
    "bloque": "A",
    "titulo": "Violencia de Género, Igualdad y Sistema VioGén-2",
    "norm": "LO 1/2004, Ley 4/2023, Inst. SES 1/2025"
  },
  {
    "num": 24,
    "bloque": "A",
    "titulo": "Introducción a la Prevención de Riesgos Laborales (PRL)",
    "norm": "Ley 31/1995"
  },
  {
    "num": 25,
    "bloque": "A",
    "titulo": "Marco normativo de PRL en la Policía Nacional",
    "norm": "RD 2/2006 y RD 67/2010"
  },
  {
    "num": 26,
    "bloque": "A",
    "titulo": "Protección de Datos Personales y Ámbito Policial",
    "norm": "RGPD, LO 3/2018, LO 7/2021"
  },
  {
    "num": 27,
    "bloque": "B",
    "titulo": "Derechos Humanos: DUDH, CEDH y Prevención de la Tortura",
    "norm": "DUDH 1948, CEDH 1950, OPCAT"
  },
  {
    "num": 28,
    "bloque": "B",
    "titulo": "Globalización y Antiglobalización",
    "norm": "Sociología Internacional"
  },
  {
    "num": 29,
    "bloque": "B",
    "titulo": "Actitudes y Valores Sociales: Prejuicios y Estereotipos",
    "norm": "Psicología Social"
  },
  {
    "num": 30,
    "bloque": "B",
    "titulo": "Principios Éticos y Delitos de Odio",
    "norm": "Art. 510 CP y Código Europeo Ética"
  },
  {
    "num": 31,
    "bloque": "B",
    "titulo": "Inmigración: Movimientos Migratorios e Integración",
    "norm": "Sociología de las Migraciones"
  },
  {
    "num": 32,
    "bloque": "B",
    "titulo": "Geografía Humana y Demografía",
    "norm": "Indicadores Demográficos"
  },
  {
    "num": 33,
    "bloque": "B",
    "titulo": "La Seguridad: Teorías Criminológicas y Delincuencia",
    "norm": "Criminología Aplicada"
  },
  {
    "num": 34,
    "bloque": "B",
    "titulo": "Drogodependencias: Clasificación, Efectos y Prevención",
    "norm": "OMS / PNSD"
  },
  {
    "num": 35,
    "bloque": "B",
    "titulo": "Desarrollo Sostenible y Agenda 2030",
    "norm": "Informe Brundtland / ODS"
  },
  {
    "num": 36,
    "bloque": "B",
    "titulo": "Gramática de la Lengua Española",
    "norm": "NGLE (RAE)"
  },
  {
    "num": 37,
    "bloque": "B",
    "titulo": "Ortografía de la Lengua Española",
    "norm": "OLE 2010 y DLE (RAE)"
  },
  {
    "num": 38,
    "bloque": "C",
    "titulo": "Sistemas Operativos: Arquitectura y Procesos",
    "norm": "Informática Básica"
  },
  {
    "num": 39,
    "bloque": "C",
    "titulo": "Redes Informáticas: Modelo OSI, TCP/IP y Protocolos",
    "norm": "Estándares IEEE / IETF"
  },
  {
    "num": 40,
    "bloque": "C",
    "titulo": "Inteligencia: Ciclo de Inteligencia y Fuentes OSINT",
    "norm": "Doctrina de Inteligencia"
  },
  {
    "num": 41,
    "bloque": "C",
    "titulo": "Ciberdelincuencia y Agentes de la Amenaza",
    "norm": "INCIBE / CCN-CERT"
  },
  {
    "num": 42,
    "bloque": "C",
    "titulo": "Origen de las Armas de Fuego y Reglamento de Armas",
    "norm": "RD 137/1993 y RD 726/2020"
  },
  {
    "num": 43,
    "bloque": "C",
    "titulo": "El Vehículo Prioritario: Facultades y Señal V-1",
    "norm": "RDL 6/2015 y RD 1428/2003"
  },
  {
    "num": 44,
    "bloque": "C",
    "titulo": "Seguridad en la Conducción de Vehículos Prioritarios",
    "norm": "Seguridad Activa, Pasiva y ADAS"
  },
  {
    "num": 45,
    "bloque": "C",
    "titulo": "PRL en Seguridad Vial",
    "norm": "Factor Humano, Vía y Vehículo"
  }
];

export const BASE_QUESTIONS: StudyQuestion[] = [
  {
    "id": "base_t01_1",
    "tema": 1,
    "bloque": "A",
    "enunciado": "Según el art. 22.1 del Código Civil, ¿cuál es el plazo general de residencia legal para adquirir la nacionalidad española?",
    "opciones": [
      "10 años.",
      "5 años.",
      "2 años."
    ],
    "correcta": 0,
    "ref": "Art. 22.1 CC",
    "exp": "El plazo general es de 10 años; 5 para refugiados; 2 para nacionales de origen de países iberoamericanos, Andorra, Filipinas, Guinea Ecuatorial, Portugal o sefardíes; 1 en supuestos especiales.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689600000,
    "isBase": true
  },
  {
    "id": "base_t01_2",
    "tema": 1,
    "bloque": "A",
    "enunciado": "Conforme al art. 1.1 del Código Civil, las fuentes del ordenamiento jurídico español son:",
    "opciones": [
      "La ley, la costumbre y los principios generales del derecho.",
      "La ley, la jurisprudencia y la doctrina científica.",
      "La Constitución, el reglamento y la costumbre."
    ],
    "correcta": 0,
    "ref": "Art. 1.1 CC",
    "exp": "Las fuentes directas son la ley, la costumbre y los principios generales del derecho. La jurisprudencia complementa el ordenamiento (art. 1.6 CC).",
    "fuente": "Base Edupol 2026",
    "ts": 1735689601000,
    "isBase": true
  },
  {
    "id": "base_t02_1",
    "tema": 2,
    "bloque": "A",
    "enunciado": "Según el art. 17.2 de la Constitución Española, la detención preventiva no podrá durar en todo caso más de:",
    "opciones": [
      "48 horas.",
      "72 horas.",
      "24 horas."
    ],
    "correcta": 1,
    "ref": "Art. 17.2 CE",
    "exp": "No podrá durar más del tiempo estrictamente necesario para las averiguaciones tendentes al esclarecimiento de los hechos, y en el plazo máximo de 72 horas el detenido debe ser puesto en libertad o a disposición judicial.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689602000,
    "isBase": true
  },
  {
    "id": "base_t02_2",
    "tema": 2,
    "bloque": "A",
    "enunciado": "Conforme al art. 55.1 CE, el derecho del art. 17.3 (información de derechos y asistencia de abogado al detenido) solo podrá suspenderse:",
    "opciones": [
      "En los estados de excepción y sitio.",
      "Únicamente en el estado de sitio.",
      "En los estados de alarma, excepción y sitio."
    ],
    "correcta": 1,
    "ref": "Art. 55.1 CE",
    "exp": "El art. 55.1 CE exceptúa expresamente el apartado 3 del art. 17 para el supuesto de declaración del estado de excepción; solo es suspendible en el estado de sitio.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689603000,
    "isBase": true
  },
  {
    "id": "base_t03_1",
    "tema": 3,
    "bloque": "A",
    "enunciado": "¿De cuántos miembros se compone el Tribunal Constitucional y por cuánto tiempo son designados?",
    "opciones": [
      "12 miembros por un período de 9 años, renovados por terceras partes cada 3.",
      "20 miembros por 5 años.",
      "12 miembros por 6 años renovados por mitades."
    ],
    "correcta": 0,
    "ref": "Art. 159 CE",
    "exp": "Se compone de 12 miembros (4 Congreso, 4 Senado, 2 Gobierno y 2 CGPJ) nombrados por 9 años y renovados por tercios cada 3.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689604000,
    "isBase": true
  },
  {
    "id": "base_t03_2",
    "tema": 3,
    "bloque": "A",
    "enunciado": "El procedimiento agravado de reforma constitucional (art. 168 CE) exige aprobación inicial del principio por mayoría de:",
    "opciones": [
      "Tres quintos de cada Cámara.",
      "Dos tercios de cada Cámara y disolución inmediata de las Cortes.",
      "Mayoría absoluta del Congreso y simple del Senado."
    ],
    "correcta": 1,
    "ref": "Art. 168.1 CE",
    "exp": "Se aplica a la revisión total o parcial que afecte al Título Preliminar, Cap. II Sec. 1.ª del Título I o Título II (Corona).",
    "fuente": "Base Edupol 2026",
    "ts": 1735689605000,
    "isBase": true
  },
  {
    "id": "base_t04_1",
    "tema": 4,
    "bloque": "A",
    "enunciado": "En el Derecho de la Unión Europea, la norma de alcance general, obligatoria en todos sus elementos y directamente aplicable en cada Estado miembro es:",
    "opciones": [
      "La Directiva.",
      "El Reglamento.",
      "La Recomendación."
    ],
    "correcta": 1,
    "ref": "Art. 288 TFUE",
    "exp": "El Reglamento es directamente aplicable sin necesidad de transposición; la Directiva obliga en cuanto al resultado dejando forma y medios a cada Estado.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689606000,
    "isBase": true
  },
  {
    "id": "base_t04_2",
    "tema": 4,
    "bloque": "A",
    "enunciado": "¿Dónde tiene su sede la Agencia de la Unión Europea para la Cooperación Policial (EUROPOL)?",
    "opciones": [
      "Lyon (Francia).",
      "La Haya (Países Bajos).",
      "Estrasburgo (Francia)."
    ],
    "correcta": 1,
    "ref": "Reglamento (UE) 2016/794",
    "exp": "Europol tiene sede en La Haya (Países Bajos); Interpol tiene su sede en Lyon (Francia).",
    "fuente": "Base Edupol 2026",
    "ts": 1735689607000,
    "isBase": true
  },
  {
    "id": "base_t05_1",
    "tema": 5,
    "bloque": "A",
    "enunciado": "Según el art. 55.3 de la Ley 40/2015 (LRJSP), en la organización central de la AGE son órganos superiores:",
    "opciones": [
      "Los Ministros y los Secretarios de Estado.",
      "Los Subsecretarios y los Directores Generales.",
      "Los Ministros, Secretarios de Estado y Subsecretarios."
    ],
    "correcta": 0,
    "ref": "Art. 55.3 Ley 40/2015",
    "exp": "Son órganos superiores los Ministros y Secretarios de Estado; son órganos directivos los Subsecretarios, Secretarios Generales, SGT, Directores Generales y Subdirectores Generales.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689608000,
    "isBase": true
  },
  {
    "id": "base_t05_2",
    "tema": 5,
    "bloque": "A",
    "enunciado": "Según la Ley 39/2015 (LPACAP), el plazo para interponer recurso potestativo de reposición contra un acto administrativo expreso es de:",
    "opciones": [
      "Un mes.",
      "Tres meses.",
      "Quince días hábiles."
    ],
    "correcta": 0,
    "ref": "Art. 124.1 Ley 39/2015",
    "exp": "El plazo para interponer recurso de reposición si el acto fuera expreso es de un mes.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689609000,
    "isBase": true
  },
  {
    "id": "base_t06_1",
    "tema": 6,
    "bloque": "A",
    "enunciado": "Conforme al art. 8.2 del TREBEP (RDL 5/2015), ¿cuál de los siguientes NO es una clase de empleado público?",
    "opciones": [
      "Personal eventual.",
      "Personal laboral.",
      "Personal contratado mercantil."
    ],
    "correcta": 2,
    "ref": "Art. 8.2 RDL 5/2015",
    "exp": "El TREBEP clasifica a los empleados públicos en: funcionarios de carrera, funcionarios interinos, personal laboral y personal eventual.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689610000,
    "isBase": true
  },
  {
    "id": "base_t06_2",
    "tema": 6,
    "bloque": "A",
    "enunciado": "Según el art. 12 del TREBEP, el empleado público que en virtud de nombramiento y con carácter no permanente solo realiza funciones expresamente calificadas como de confianza o asesoramiento especial es:",
    "opciones": [
      "Personal eventual.",
      "Funcionario interino.",
      "Personal directivo profesional."
    ],
    "correcta": 0,
    "ref": "Art. 12.1 TREBEP",
    "exp": "El nombramiento y cese del personal eventual son libres y en todo caso cesa cuando cesa la autoridad a la que presta función de confianza.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689611000,
    "isBase": true
  },
  {
    "id": "base_t07_1",
    "tema": 7,
    "bloque": "A",
    "enunciado": "Conforme al RD 207/2024 de estructura orgánica básica del Ministerio del Interior, ¿qué Dirección General asume las competencias en materia de protección internacional y relaciones con Delegaciones del Gobierno sobre asilo?",
    "opciones": [
      "La Dirección General de Protección Internacional.",
      "La Dirección General de Política Interior.",
      "La Dirección General de Coordinación y Estudios."
    ],
    "correcta": 0,
    "ref": "Art. 15 RD 207/2024",
    "exp": "El RD 207/2024 creó la Dirección General de Protección Internacional (dependiente de la Subsecretaría del Interior), separándola de Política Interior.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689612000,
    "isBase": true
  },
  {
    "id": "base_t07_2",
    "tema": 7,
    "bloque": "A",
    "enunciado": "Según el RD 207/2024, ¿de qué órgano superior depende directamente la Dirección General de la Policía y el CITCO?",
    "opciones": [
      "De la Subsecretaría del Interior.",
      "De la Secretaría de Estado de Seguridad.",
      "Directamente de la persona titular del Ministerio del Interior."
    ],
    "correcta": 1,
    "ref": "Art. 2 RD 207/2024",
    "exp": "De la Secretaría de Estado de Seguridad (SES) dependen directamente la DGP, la DGGC, la SGIIPP, la DGCE, la DGRIE y el CITCO.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689613000,
    "isBase": true
  },
  {
    "id": "base_t08_1",
    "tema": 8,
    "bloque": "A",
    "enunciado": "Según la Orden INT/859/2023, en una Comisaría Provincial que sea a su vez sede de Jefatura Superior de Policía, ¿qué unidad coordina las operaciones policiales territoriales?",
    "opciones": [
      "La Unidad de Coordinación Operativa Provincial (UCOP).",
      "El Gabinete de Coordinación Operativa Central.",
      "La Secretaría General de Operaciones."
    ],
    "correcta": 0,
    "ref": "Art. 20.2.a Orden INT/859/2023",
    "exp": "La UCOP ejerce las funciones de coordinación de las operaciones de las unidades territoriales operativas y supervisión de los servicios.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689614000,
    "isBase": true
  },
  {
    "id": "base_t08_2",
    "tema": 8,
    "bloque": "A",
    "enunciado": "Conforme a la LO 4/2010 de Régimen Disciplinario de la Policía Nacional, las faltas muy graves, graves y leves prescriben respectivamente a:",
    "opciones": [
      "3 años, 2 años y 1 mes.",
      "6 años, 2 años y 6 meses.",
      "3 años, 1 año y 2 meses."
    ],
    "correcta": 0,
    "ref": "Art. 15.1 LO 4/2010",
    "exp": "Prescripción de faltas: muy graves a los 3 años, graves a los 2 años y leves al mes desde su comisión.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689615000,
    "isBase": true
  },
  {
    "id": "base_t09_1",
    "tema": 9,
    "bloque": "A",
    "enunciado": "Según el art. 5.2.c) de la LO 2/1986 de Fuerzas y Cuerpos de Seguridad, en el ejercicio de sus funciones los agentes deben regirse en el uso de armas y medios por los principios de:",
    "opciones": [
      "Congruencia, oportunidad y proporcionalidad.",
      "Legalidad, eficacia y jerarquía.",
      "Imparcialidad, neutralidad y economía."
    ],
    "correcta": 0,
    "ref": "Art. 5.2.c) LO 2/1986",
    "exp": "Los tres principios esenciales de actuación con medios coercitivos son Congruencia, Oportunidad y Proporcionalidad (regla COP).",
    "fuente": "Base Edupol 2026",
    "ts": 1735689616000,
    "isBase": true
  },
  {
    "id": "base_t09_2",
    "tema": 9,
    "bloque": "A",
    "enunciado": "Conforme al art. 12.1.A de la LO 2/1986, la expedición del DNI y de los pasaportes corresponde en todo el territorio nacional a:",
    "opciones": [
      "La Policía Nacional.",
      "La Guardia Civil.",
      "Las Policías Autonómicas en su territorio."
    ],
    "correcta": 0,
    "ref": "Art. 12.1.A.a) LO 2/1986",
    "exp": "DNI, pasaportes, control de entrada/salida, extranjería, refugio, extradición, juego y estupefacientes son competencias exclusivas de la Policía Nacional.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689617000,
    "isBase": true
  },
  {
    "id": "base_t10_1",
    "tema": 10,
    "bloque": "A",
    "enunciado": "Según el art. 30 de la LO 4/2000 y el Código de Fronteras Schengen, la estancia de corta duración en territorio español no podrá exceder de:",
    "opciones": [
      "90 días en cualquier período de 180 días.",
      "60 días en cualquier período de 180 días.",
      "90 días por año natural."
    ],
    "correcta": 0,
    "ref": "Art. 30.1 LO 4/2000",
    "exp": "El límite de estancia de corta duración en el espacio Schengen es de 90 días dentro de cualquier período móvil de 180 días.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689618000,
    "isBase": true
  },
  {
    "id": "base_t10_2",
    "tema": 10,
    "bloque": "A",
    "enunciado": "Conforme al nuevo Reglamento de Extranjería (RD 1155/2024, art. 57), la actividad laboral compatible con la autorización de estancia de larga duración por estudios superiores no podrá superar:",
    "opciones": [
      "Las 30 horas semanales.",
      "Las 20 horas semanales.",
      "Las 40 horas semanales."
    ],
    "correcta": 0,
    "ref": "Art. 57 RD 1155/2024",
    "exp": "El nuevo Reglamento de Extranjería (RD 1155/2024) mantiene el máximo de 30 horas semanales para compatibilizar trabajo y estancia por estudios.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689619000,
    "isBase": true
  },
  {
    "id": "base_t11_1",
    "tema": 11,
    "bloque": "A",
    "enunciado": "Conforme al art. 62.2 de la LO 4/2000 de Extranjería, el internamiento de un extranjero en un CIE previa autorización judicial se mantendrá por el tiempo imprescindible y en ningún caso excederá de:",
    "opciones": [
      "40 días.",
      "60 días.",
      "72 días."
    ],
    "correcta": 1,
    "ref": "Art. 62.2 LO 4/2000",
    "exp": "El límite máximo absoluto de internamiento en un Centro de Internamiento de Extranjeros (CIE) es de 60 días.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689620000,
    "isBase": true
  },
  {
    "id": "base_t11_2",
    "tema": 11,
    "bloque": "A",
    "enunciado": "Según el art. 58.1 de la LO 4/2000, la expulsión conlleva prohibición de entrada en territorio español cuya duración general no excederá de:",
    "opciones": [
      "Dos años.",
      "Tres años.",
      "Cinco años."
    ],
    "correcta": 2,
    "ref": "Art. 58.1 LO 4/2000",
    "exp": "Con carácter general no excederá de 5 años; excepcionalmente hasta 10 años cuando suponga amenaza grave para el orden, seguridad o salud públicos.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689621000,
    "isBase": true
  },
  {
    "id": "base_t12_1",
    "tema": 12,
    "bloque": "A",
    "enunciado": "En la Ley 12/2009 reguladora del derecho de asilo y protección subsidiaria, el principio de «no devolución» (non-refoulement) implica que:",
    "opciones": [
      "Ninguna persona puede ser devuelta o expulsada a un país donde su vida o libertad peligren o sufra tortura.",
      "No se devuelven tasas administrativas por solicitud denegada.",
      "El solicitante no puede renunciar voluntariamente a su solicitud."
    ],
    "correcta": 0,
    "ref": "Arts. 5 y 19 Ley 12/2009",
    "exp": "La solicitud de protección internacional suspende la ejecución de cualquier proceso de devolución, expulsión o extradición hacia territorios de riesgo.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689622000,
    "isBase": true
  },
  {
    "id": "base_t12_2",
    "tema": 12,
    "bloque": "A",
    "enunciado": "¿Qué órgano colegiado adscrito al Ministerio del Interior examina las solicitudes de protección internacional y eleva propuesta al Ministro?",
    "opciones": [
      "La Comisión Interministerial de Asilo y Refugio (CIAR).",
      "El Consejo de Política de Seguridad.",
      "La Junta Nacional de Extranjería."
    ],
    "correcta": 0,
    "ref": "Art. 23 Ley 12/2009",
    "exp": "La CIAR estudia los expedientes instruidos por la Oficina de Asilo y Refugio (OAR) y eleva la propuesta de resolución al Ministro del Interior.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689623000,
    "isBase": true
  },
  {
    "id": "base_t13_1",
    "tema": 13,
    "bloque": "A",
    "enunciado": "Según la Ley 5/2014 de Seguridad Privada, la realización de averiguaciones y obtención de información y pruebas sobre conductas o hechos privados corresponde con carácter exclusivo a:",
    "opciones": [
      "Los Jefes de Seguridad.",
      "Los Detectives Privados.",
      "Los Directores de Seguridad."
    ],
    "correcta": 1,
    "ref": "Art. 37 y 48 Ley 5/2014",
    "exp": "La investigación privada a solicitud de personas legitimadas es función exclusiva y excluyente de los despachos y detectives privados habilitados.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689624000,
    "isBase": true
  },
  {
    "id": "base_t13_2",
    "tema": 13,
    "bloque": "A",
    "enunciado": "Conforme al art. 49.4 de la Ley 5/2014 de Seguridad Privada, los informes de investigación elaborados por un detective privado deberán conservarse archivados al menos durante:",
    "opciones": [
      "Un año.",
      "Tres años.",
      "Cinco años."
    ],
    "correcta": 1,
    "ref": "Art. 49.4 Ley 5/2014",
    "exp": "Deben conservarse archivados, al menos, durante tres años, a disposición de los órganos policiales y judiciales competentes.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689625000,
    "isBase": true
  },
  {
    "id": "base_t14_1",
    "tema": 14,
    "bloque": "A",
    "enunciado": "Según el art. 16.2 de la LO 4/2015 (Seguridad Ciudadana), el traslado a dependencias policiales a efectos de identificación no podrá superar en ningún caso:",
    "opciones": [
      "Dos horas.",
      "Seis horas.",
      "Doce horas."
    ],
    "correcta": 1,
    "ref": "Art. 16.2 LO 4/2015",
    "exp": "La diligencia de identificación en dependencias policiales durará el tiempo estrictamente necesario y en todo caso nunca más de 6 horas.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689626000,
    "isBase": true
  },
  {
    "id": "base_t14_2",
    "tema": 14,
    "bloque": "A",
    "enunciado": "Según el art. 16.3 de la LO 4/2015, ¿con qué periodicidad se remite al Ministerio Fiscal extracto de las diligencias del libro-registro de identificaciones y cuándo se cancelan sus asientos de oficio?",
    "opciones": [
      "Mensualmente al Ministerio Fiscal y cancelación a los 3 años.",
      "Trimestralmente al Ministerio Fiscal y cancelación a los 5 años.",
      "Mensualmente al Juez de Guardia y cancelación al año."
    ],
    "correcta": 0,
    "ref": "Art. 16.3 LO 4/2015",
    "exp": "Se remite extracto mensual al Ministerio Fiscal con expresión del tiempo empleado, y los asientos se cancelan de oficio a los 3 años.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689627000,
    "isBase": true
  },
  {
    "id": "base_t15_1",
    "tema": 15,
    "bloque": "A",
    "enunciado": "¿Qué órgano dependiente de la Secretaría de Estado de Seguridad impulsa, coordina y supervisa el sistema de protección de infraestructuras críticas?",
    "opciones": [
      "El CNPIC.",
      "El CITCO.",
      "El INCIBE."
    ],
    "correcta": 0,
    "ref": "Art. 6 Ley 8/2011",
    "exp": "El Centro Nacional de Protección de Infraestructuras Críticas (CNPIC) es el órgano ministerial responsable del impulso y coordinación del sistema PIC.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689628000,
    "isBase": true
  },
  {
    "id": "base_t15_2",
    "tema": 15,
    "bloque": "A",
    "enunciado": "Según el art. 14.5 de la Ley 8/2011, las medidas policiales de vigilancia, prevención y reacción complementarias a las del operador crítico se recogen en:",
    "opciones": [
      "Los Planes de Apoyo Operativo (PAO).",
      "Los Planes de Seguridad del Operador (PSO).",
      "Los Planes Estratégicos Sectoriales (PES)."
    ],
    "correcta": 0,
    "ref": "Art. 14.5 Ley 8/2011",
    "exp": "Los PAO son elaborados por el cuerpo policial competente para cada infraestructura crítica concreta.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689629000,
    "isBase": true
  },
  {
    "id": "base_t16_1",
    "tema": 16,
    "bloque": "A",
    "enunciado": "Conforme al art. 16.1 del Código Penal, hay tentativa cuando el sujeto:",
    "opciones": [
      "Da principio a la ejecución del delito directamente por hechos exteriores y el resultado no se produce por causas independientes de su voluntad.",
      "Idea el delito en su fuero interno sin iniciar actos externos.",
      "Desiste voluntariamente antes de consumar el delito."
    ],
    "correcta": 0,
    "ref": "Art. 16.1 CP",
    "exp": "El desistimiento voluntario exime de responsabilidad penal por el delito intentado (art. 16.2 CP), salvo por los actos ya ejecutados si constituyen otro delito.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689630000,
    "isBase": true
  },
  {
    "id": "base_t16_2",
    "tema": 16,
    "bloque": "A",
    "enunciado": "Según el art. 19 del Código Penal, los menores de dieciocho años:",
    "opciones": [
      "No serán responsables criminalmente con arreglo al Código Penal, pudiendo serlo conforme a la LO 5/2000.",
      "Responden conforme al Código Penal a partir de los dieciséis años.",
      "Son absolutamente inimputables hasta los dieciocho años sin medida judicial alguna."
    ],
    "correcta": 0,
    "ref": "Art. 19 CP y LO 5/2000",
    "exp": "Entre los 14 y los 18 años se aplica la Ley Orgánica 5/2000 reguladora de la responsabilidad penal de los menores.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689631000,
    "isBase": true
  },
  {
    "id": "base_t17_1",
    "tema": 17,
    "bloque": "A",
    "enunciado": "Según el art. 139.1 del Código Penal, ¿cuál de estas circunstancias cualifica el homicidio como delito de asesinato?",
    "opciones": [
      "Concurrir alevosía, precio/recompensa, ensañamiento o facilitar/evitar descubrir otro delito.",
      "Cometer el hecho de noche o en despoblado.",
      "Que la víctima sea mayor de 65 años únicamente."
    ],
    "correcta": 0,
    "ref": "Art. 139.1 CP",
    "exp": "Cualquiera de esas cuatro circunstancias convierte el homicidio en asesinato (prisión de 15 a 25 años).",
    "fuente": "Base Edupol 2026",
    "ts": 1735689632000,
    "isBase": true
  },
  {
    "id": "base_t17_2",
    "tema": 17,
    "bloque": "A",
    "enunciado": "En el delito de detención ilegal (art. 163.2 CP), si el culpable diera libertad al encerrado o detenido dentro de los tres primeros días sin haber logrado el objeto que se había propuesto:",
    "opciones": [
      "Se impondrá la pena inferior en grado.",
      "Quedará exento de pena.",
      "Se impondrá la pena superior en grado."
    ],
    "correcta": 0,
    "ref": "Art. 163.2 CP",
    "exp": "Es un tipo privilegiado/atenuado que rebaja la pena en un grado respecto al tipo básico (4 a 6 años).",
    "fuente": "Base Edupol 2026",
    "ts": 1735689633000,
    "isBase": true
  },
  {
    "id": "base_t18_1",
    "tema": 18,
    "bloque": "A",
    "enunciado": "Según el art. 234.2 del Código Penal, ¿qué cuantía separa el delito leve de hurto del tipo básico (cuando no concurran agravantes del art. 235)?",
    "opciones": [
      "300 euros.",
      "400 euros.",
      "600 euros."
    ],
    "correcta": 1,
    "ref": "Art. 234.2 CP",
    "exp": "Si la cuantía de lo sustraído no excede de 400 euros (y no concurre agravante del art. 235), constituye delito leve de hurto.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689634000,
    "isBase": true
  },
  {
    "id": "base_t18_2",
    "tema": 18,
    "bloque": "A",
    "enunciado": "Ocupar sin autorización debida un inmueble, vivienda o edificio ajenos que NO constituyan morada, o mantenerse en ellos contra la voluntad de su titular, constituye delito de:",
    "opciones": [
      "Usurpación (art. 245.2 CP).",
      "Allanamiento de morada (art. 202 CP).",
      "Robo con fuerza en las cosas (art. 238 CP)."
    ],
    "correcta": 0,
    "ref": "Art. 245.2 CP",
    "exp": "Si el inmueble constituye morada se comete allanamiento de morada (art. 202 CP); si no es morada, usurpación (art. 245.2 CP).",
    "fuente": "Base Edupol 2026",
    "ts": 1735689635000,
    "isBase": true
  },
  {
    "id": "base_t19_1",
    "tema": 19,
    "bloque": "A",
    "enunciado": "Según el art. 550.1 CP, cometen delito de atentado quienes agredieren o, con intimidación grave o violencia, opusieren resistencia grave a la autoridad, sus agentes o funcionarios públicos cuando:",
    "opciones": [
      "Se hallen en el ejercicio de las funciones de sus cargos o con ocasión de ellas.",
      "Resulten necesariamente lesionados con baja médica.",
      "Actúen exclusivamente vistiendo uniforme reglamentario."
    ],
    "correcta": 0,
    "ref": "Art. 550.1 CP",
    "exp": "El tipo exige hallarse en el ejercicio de sus funciones o con ocasión de ellas, sin requerir resultado lesivo.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689636000,
    "isBase": true
  },
  {
    "id": "base_t19_2",
    "tema": 19,
    "bloque": "A",
    "enunciado": "La resistencia o desobediencia grave a la autoridad o sus agentes en el ejercicio de sus funciones, que no esté comprendida en el delito de atentado, se tipifica en:",
    "opciones": [
      "Art. 556.1 CP.",
      "Art. 544 CP.",
      "Art. 561 CP."
    ],
    "correcta": 0,
    "ref": "Art. 556.1 CP",
    "exp": "El art. 556.1 CP castiga la resistencia no grave/simple y la desobediencia grave a la autoridad o sus agentes.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689637000,
    "isBase": true
  },
  {
    "id": "base_t20_1",
    "tema": 20,
    "bloque": "A",
    "enunciado": "Acceder sin autorización y vulnerando medidas de seguridad a todo o parte de un sistema de información se tipifica en el Código Penal en el:",
    "opciones": [
      "Art. 197 bis.",
      "Art. 248.",
      "Art. 264 ter."
    ],
    "correcta": 0,
    "ref": "Art. 197 bis.1 CP",
    "exp": "El art. 197 bis CP regula el acceso ilícito (intrusismo informático) y la interceptación de transmisiones de datos no públicas.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689638000,
    "isBase": true
  },
  {
    "id": "base_t20_2",
    "tema": 20,
    "bloque": "A",
    "enunciado": "Borrar, dañar, deteriorar, alterar, suprimir o hacer inaccesibles datos o programas informáticos ajenos sin autorización y de manera grave se castiga en el:",
    "opciones": [
      "Art. 264 CP.",
      "Art. 255 CP.",
      "Art. 197 ter CP."
    ],
    "correcta": 0,
    "ref": "Art. 264.1 CP",
    "exp": "El art. 264 CP tipifica los daños informáticos, agravándose en el art. 264.2 si afecta a servicios esenciales o infraestructuras críticas.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689639000,
    "isBase": true
  },
  {
    "id": "base_t21_1",
    "tema": 21,
    "bloque": "A",
    "enunciado": "Conforme al art. 520.5 de la LECrim y la Instrucción SES 1/2024 sobre el protocolo de detención policial, el abogado designado deberá acudir al centro de detención con la máxima premura y en un plazo máximo de:",
    "opciones": [
      "2 horas.",
      "3 horas desde la recepción del encargo.",
      "8 horas."
    ],
    "correcta": 1,
    "ref": "Art. 520.5 LECrim / Inst. SES 1/2024",
    "exp": "El plazo máximo de comparecencia del letrado es de 3 horas desde la recepción del encargo; transcurrido sin comparecencia puede procederse a la declaración si el detenido consiente.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689640000,
    "isBase": true
  },
  {
    "id": "base_t21_2",
    "tema": 21,
    "bloque": "A",
    "enunciado": "Según la LO 6/1984 reguladora del procedimiento de Habeas Corpus, desde que se dicta el auto de incoación el Juez deberá practicar actuaciones y dictar resolución en un plazo máximo de:",
    "opciones": [
      "12 horas.",
      "24 horas.",
      "48 horas."
    ],
    "correcta": 1,
    "ref": "Art. 7 LO 6/1984",
    "exp": "El procedimiento de Habeas Corpus se rige por la agilidad: máximo 24 horas desde el auto de incoación para resolver.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689641000,
    "isBase": true
  },
  {
    "id": "base_t22_1",
    "tema": 22,
    "bloque": "A",
    "enunciado": "Según el art. 1 de la Ley 4/2015 del Estatuto de la Víctima del Delito, sus disposiciones son aplicables a las víctimas de delitos cometidos o perseguibles en España:",
    "opciones": [
      "Con independencia de su nacionalidad, edad o de si disfrutan o no de residencia legal.",
      "Solo si tienen residencia legal en territorio español.",
      "Únicamente a ciudadanos de la Unión Europea."
    ],
    "correcta": 0,
    "ref": "Art. 1 Ley 4/2015",
    "exp": "El Estatuto protege a todas las víctimas sin distinción por nacionalidad, edad o situación administrativa.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689642000,
    "isBase": true
  },
  {
    "id": "base_t22_2",
    "tema": 22,
    "bloque": "A",
    "enunciado": "Conforme al art. 2.b) de la Ley 4/2015, en caso de muerte o desaparición causada directamente por un delito, el cónyuge no separado y los hijos tienen la consideración de:",
    "opciones": [
      "Víctimas indirectas.",
      "Testigos protegidos.",
      "Perjudicados civiles exclusivamente."
    ],
    "correcta": 0,
    "ref": "Art. 2.b) Ley 4/2015",
    "exp": "Salvo que fueran responsables de los hechos, tienen la condición legal de víctimas indirectas.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689643000,
    "isBase": true
  },
  {
    "id": "base_t23_1",
    "tema": 23,
    "bloque": "A",
    "enunciado": "Mediante la Instrucción 1/2025 de la Secretaría de Estado de Seguridad se aprobó el protocolo de actuación policial para la puesta en funcionamiento de la evolución tecnológica y operativa del sistema de seguimiento de violencia de género denominado:",
    "opciones": [
      "Sistema VioGén-2.",
      "Sistema SIRENE-2.",
      "Sistema SIVE-VG."
    ],
    "correcta": 0,
    "ref": "Instrucción SES 1/2025",
    "exp": "La Instrucción SES 1/2025 regula la implantación del Sistema VioGén-2, actualizando la valoración policial del riesgo y la protección integral a las víctimas de violencia de género.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689644000,
    "isBase": true
  },
  {
    "id": "base_t23_2",
    "tema": 23,
    "bloque": "A",
    "enunciado": "Según el art. 3.i de la Ley 4/2023 (Ley LGTBI/Trans), la vivencia interna e individual del sexo tal y como cada persona la siente y autodefine, pudiendo o no corresponder con el sexo asignado al nacer, es la:",
    "opciones": [
      "Identidad sexual.",
      "Expresión de género.",
      "Orientación sexual."
    ],
    "correcta": 0,
    "ref": "Art. 3.i Ley 4/2023",
    "exp": "El art. 3.i define literalmente de ese modo la «identidad sexual».",
    "fuente": "Base Edupol 2026",
    "ts": 1735689645000,
    "isBase": true
  },
  {
    "id": "base_t24_1",
    "tema": 24,
    "bloque": "A",
    "enunciado": "Según el art. 16 de la Ley 31/1995 de Prevención de Riesgos Laborales, los instrumentos esenciales para la gestión y aplicación del plan de prevención son:",
    "opciones": [
      "La evaluación de riesgos laborales y la planificación de la actividad preventiva.",
      "El parte de baja y el contrato de trabajo.",
      "El libro de visitas y las sanciones disciplinarias."
    ],
    "correcta": 0,
    "ref": "Art. 16.2 Ley 31/1995",
    "exp": "Evaluación inicial de riesgos y planificación de la actividad preventiva son los dos pilares esenciales del plan.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689646000,
    "isBase": true
  },
  {
    "id": "base_t24_2",
    "tema": 24,
    "bloque": "A",
    "enunciado": "Entre los principios de la acción preventiva del art. 15.1 de la Ley 31/1995 (LPRL) figura expresamente:",
    "opciones": [
      "Adoptar medidas que antepongan la protección colectiva a la individual.",
      "Adaptar la persona al puesto de trabajo.",
      "Priorizar siempre el EPI frente a la eliminación del riesgo."
    ],
    "correcta": 0,
    "ref": "Art. 15.1.h) Ley 31/1995",
    "exp": "Siempre se antepone la protección colectiva a la individual y se adapta el trabajo a la persona (no al revés).",
    "fuente": "Base Edupol 2026",
    "ts": 1735689647000,
    "isBase": true
  },
  {
    "id": "base_t25_1",
    "tema": 25,
    "bloque": "A",
    "enunciado": "¿Qué Real Decreto regula específicamente la Prevención de Riesgos Laborales en la actividad de los funcionarios de la Policía Nacional?",
    "opciones": [
      "RD 2/2006.",
      "RD 137/1993.",
      "RD 207/2024."
    ],
    "correcta": 0,
    "ref": "RD 2/2006",
    "exp": "El RD 2/2006 adapta la normativa de PRL a las peculiaridades operativas de la función policial en la Policía Nacional.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689648000,
    "isBase": true
  },
  {
    "id": "base_t25_2",
    "tema": 25,
    "bloque": "A",
    "enunciado": "Según el RD 2/2006, ¿quién ostenta la presidencia de la Comisión de Seguridad y Salud Laboral Policial?",
    "opciones": [
      "La persona titular de la Dirección General de la Policía (o en quien delegue).",
      "El Ministro de Trabajo.",
      "El Jefe de la División de Formación."
    ],
    "correcta": 0,
    "ref": "Art. 10 RD 2/2006",
    "exp": "La Comisión de Seguridad y Salud Laboral Policial es el órgano paritario de participación y consulta presidido por el DGP.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689649000,
    "isBase": true
  },
  {
    "id": "base_t26_1",
    "tema": 26,
    "bloque": "A",
    "enunciado": "Conforme al art. 8.3 de la LO 7/2021 (protección de datos en el ámbito penal y policial), con carácter general el plazo máximo para la supresión de datos personales por las autoridades competentes será de:",
    "opciones": [
      "Veinte años.",
      "Cinco años.",
      "Diez años."
    ],
    "correcta": 0,
    "ref": "Art. 8.3 LO 7/2021",
    "exp": "El plazo máximo general de conservación antes de la supresión es de 20 años, con revisiones periódicas como máximo cada 3 años.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689650000,
    "isBase": true
  },
  {
    "id": "base_t26_2",
    "tema": 26,
    "bloque": "A",
    "enunciado": "Según el art. 12.6 de la LO 3/2018 (LOPDGDD), los titulares de la patria potestad podrán ejercitar los derechos de acceso, rectificación, supresión y oposición en nombre y representación de:",
    "opciones": [
      "Los menores de 14 años.",
      "Los menores de 16 años.",
      "Los menores de 18 años en todo caso."
    ],
    "correcta": 0,
    "ref": "Art. 12.6 LO 3/2018",
    "exp": "A partir de los 14 años el menor puede prestar consentimiento y ejercer estos derechos por sí mismo (salvo ley especial).",
    "fuente": "Base Edupol 2026",
    "ts": 1735689651000,
    "isBase": true
  },
  {
    "id": "base_t27_1",
    "tema": 27,
    "bloque": "B",
    "enunciado": "En España, ¿qué institución ejerce las funciones de Mecanismo Nacional de Prevención de la Tortura (MNP) en cumplimiento del Protocolo Facultativo OPCAT?",
    "opciones": [
      "El Defensor del Pueblo.",
      "El Consejo General del Poder Judicial.",
      "La Fiscalía General del Estado."
    ],
    "correcta": 0,
    "ref": "LO 1/2009 / OPCAT",
    "exp": "El Defensor del Pueblo realiza visitas preventivas periódicas a comisarías, CIE y centros penitenciarios.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689652000,
    "isBase": true
  },
  {
    "id": "base_t27_2",
    "tema": 27,
    "bloque": "B",
    "enunciado": "¿En qué ciudad tiene su sede el Tribunal Europeo de Derechos Humanos (TEDH)?",
    "opciones": [
      "Estrasburgo (Francia).",
      "Luxemburgo.",
      "Ginebra (Suiza)."
    ],
    "correcta": 0,
    "ref": "CEDH 1950",
    "exp": "El TEDH (Consejo de Europa) tiene sede en Estrasburgo; el TJUE (Unión Europea) está en Luxemburgo.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689653000,
    "isBase": true
  },
  {
    "id": "base_t28_1",
    "tema": 28,
    "bloque": "B",
    "enunciado": "El Foro Social Mundial (nacido en Porto Alegre en 2001 bajo el lema «Otro mundo es posible») surgió como contrapunto antiglobalización al:",
    "opciones": [
      "Foro Económico Mundial de Davos.",
      "Consejo de Seguridad de la ONU.",
      "Tratado de Maastricht."
    ],
    "correcta": 0,
    "ref": "Tema 28 - Globalización",
    "exp": "Se creó como espacio de encuentro anual alternativo al Foro Económico Mundial celebrado en Davos (Suiza).",
    "fuente": "Base Edupol 2026",
    "ts": 1735689654000,
    "isBase": true
  },
  {
    "id": "base_t28_2",
    "tema": 28,
    "bloque": "B",
    "enunciado": "¿Qué socióloga introdujo y desarrolló el concepto de «Ciudad Global» para explicar los nodos financieros y de servicios de la globalización?",
    "opciones": [
      "Saskia Sassen.",
      "Marshall McLuhan.",
      "Zygmunt Bauman."
    ],
    "correcta": 0,
    "ref": "Tema 28 - Globalización",
    "exp": "Saskia Sassen acuñó 'Ciudad Global' (1991); McLuhan 'Aldea Global'; Bauman 'Modernidad líquida'.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689655000,
    "isBase": true
  },
  {
    "id": "base_t29_1",
    "tema": 29,
    "bloque": "B",
    "enunciado": "En Psicología Social, los tres componentes clásicos de una actitud son:",
    "opciones": [
      "Cognitivo, afectivo y conductual.",
      "Social, político y económico.",
      "Genético, ambiental y cultural."
    ],
    "correcta": 0,
    "ref": "Tema 29 - Psicología Social",
    "exp": "Cognitivo (creencias/estereotipos), afectivo (sentimientos/prejuicios) y conductual (tendencia a la acción/discriminación).",
    "fuente": "Base Edupol 2026",
    "ts": 1735689656000,
    "isBase": true
  },
  {
    "id": "base_t29_2",
    "tema": 29,
    "bloque": "B",
    "enunciado": "¿Qué instrumento diseñó Theodor W. Adorno y su equipo a finales de los años 40 para medir la «personalidad autoritaria»?",
    "opciones": [
      "La Escala F.",
      "La Escala de Bogardus.",
      "La Escala de Likert."
    ],
    "correcta": 0,
    "ref": "Tema 29 - Actitudes y valores",
    "exp": "La Escala F (de Fascismo) evaluaba nueve dimensiones de la personalidad autoritaria.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689657000,
    "isBase": true
  },
  {
    "id": "base_t30_1",
    "tema": 30,
    "bloque": "B",
    "enunciado": "En el Código Penal español, la incitación pública al odio, hostilidad, discriminación o violencia contra grupos o personas por motivos racistas, antisemitas, ideológicos, de orientación sexual u otros protegidos se tipifica en:",
    "opciones": [
      "El art. 510 CP.",
      "El art. 172 CP.",
      "El art. 248 CP."
    ],
    "correcta": 0,
    "ref": "Art. 510 CP",
    "exp": "El art. 510 CP constituye el núcleo penal de los delitos de odio y discurso de odio en España.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689658000,
    "isBase": true
  },
  {
    "id": "base_t30_2",
    "tema": 30,
    "bloque": "B",
    "enunciado": "El Código Europeo de Ética de la Policía fue adoptado en el seno del Consejo de Europa mediante la:",
    "opciones": [
      "Recomendación Rec (2001) 10.",
      "Directiva 2016/680.",
      "Resolución 34/169 de la ONU."
    ],
    "correcta": 0,
    "ref": "Recomendación Rec(2001)10",
    "exp": "La Resolución 34/169 (1979) es el Código de Conducta de la ONU; la Rec (2001) 10 es el Código Europeo de Ética de la Policía.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689659000,
    "isBase": true
  },
  {
    "id": "base_t31_1",
    "tema": 31,
    "bloque": "B",
    "enunciado": "En sociología de las migraciones, el proceso por el cual un grupo minoritario adopta completamente la cultura de la sociedad receptora abandonando sus rasgos culturales propios se denomina:",
    "opciones": [
      "Asimilación.",
      "Interculturalidad.",
      "Segregación."
    ],
    "correcta": 0,
    "ref": "Tema 31 - Inmigración",
    "exp": "La asimilación implica absorción cultural unilateral; la integración o interculturalidad busca convivencia respetando identidades.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689660000,
    "isBase": true
  },
  {
    "id": "base_t31_2",
    "tema": 31,
    "bloque": "B",
    "enunciado": "Según la teoría migratoria Push-Pull (Everett Lee), la guerra, el desempleo o la persecución política en el país de origen constituyen:",
    "opciones": [
      "Factores de expulsión (push factors).",
      "Factores de atracción (pull factors).",
      "Factores vegetativos."
    ],
    "correcta": 0,
    "ref": "Tema 31 - Migraciones",
    "exp": "Push = factores que empujan a salir del país de origen; Pull = factores que atraen hacia el país de destino.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689661000,
    "isBase": true
  },
  {
    "id": "base_t32_1",
    "tema": 32,
    "bloque": "B",
    "enunciado": "La diferencia entre el número de nacimientos y el número de defunciones de una población en un período determinado se denomina:",
    "opciones": [
      "Crecimiento vegetativo o natural.",
      "Saldo migratorio.",
      "Población relativa."
    ],
    "correcta": 0,
    "ref": "Tema 32 - Demografía",
    "exp": "Crecimiento real = Crecimiento vegetativo (nacimientos - defunciones) + Saldo migratorio (inmigrantes - emigrantes).",
    "fuente": "Base Edupol 2026",
    "ts": 1735689662000,
    "isBase": true
  },
  {
    "id": "base_t32_2",
    "tema": 32,
    "bloque": "B",
    "enunciado": "Al indicador de densidad de población (habitantes por kilómetro cuadrado) se le denomina también:",
    "opciones": [
      "Población relativa.",
      "Población absoluta.",
      "Tasa bruta de natalidad."
    ],
    "correcta": 0,
    "ref": "Tema 32 - Geografía humana",
    "exp": "Población absoluta = total de habitantes; población relativa = densidad (hab./km²).",
    "fuente": "Base Edupol 2026",
    "ts": 1735689663000,
    "isBase": true
  },
  {
    "id": "base_t33_1",
    "tema": 33,
    "bloque": "B",
    "enunciado": "¿Qué autores formularon en 1982 la «Teoría de las Ventanas Rotas» en criminología?",
    "opciones": [
      "James Q. Wilson y George L. Kelling.",
      "Lawrence E. Cohen y Marcus Felson.",
      "Edwin H. Sutherland y Robert Merton."
    ],
    "correcta": 0,
    "ref": "Tema 33 - Criminología",
    "exp": "Wilson y Kelling (1982) plantearon que tolerar el desorden físico y las incivilidades menores fomenta delitos más graves.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689664000,
    "isBase": true
  },
  {
    "id": "base_t33_2",
    "tema": 33,
    "bloque": "B",
    "enunciado": "La «Teoría de las Actividades Cotidianas o Rutinarias» (1979), que explica el delito por la convergencia de delincuente motivado, objetivo propicio y ausencia de guardián eficaz, fue propuesta por:",
    "opciones": [
      "Lawrence E. Cohen y Marcus Felson.",
      "Cesare Lombroso.",
      "Travis Hirschi."
    ],
    "correcta": 0,
    "ref": "Tema 33 - Criminología",
    "exp": "Cohen y Felson destacaron el papel de las rutinas diarias y la oportunidad situacional en la comisión delictiva.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689665000,
    "isBase": true
  },
  {
    "id": "base_t34_1",
    "tema": 34,
    "bloque": "B",
    "enunciado": "Según la clasificación clásica de la OMS por sus efectos sobre el Sistema Nervioso Central, ¿cuáles de estas sustancias son DEPRESORAS?",
    "opciones": [
      "Alcohol, heroína y benzodiacepinas.",
      "Cocaína y anfetaminas.",
      "LSD y mescalina."
    ],
    "correcta": 0,
    "ref": "Tema 34 - Drogodependencias",
    "exp": "Alcohol, opiáceos y sedantes son depresores; cocaína/anfetaminas son estimulantes; LSD/cannabis son perturbadores.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689666000,
    "isBase": true
  },
  {
    "id": "base_t34_2",
    "tema": 34,
    "bloque": "B",
    "enunciado": "El fenómeno por el cual el organismo se adapta a una droga requiriendo dosis cada vez mayores para lograr el mismo efecto inicial se denomina:",
    "opciones": [
      "Tolerancia.",
      "Síndrome de abstinencia.",
      "Sobredosis aguda."
    ],
    "correcta": 0,
    "ref": "Tema 34 - Drogodependencias",
    "exp": "La tolerancia es uno de los criterios diagnósticos clásicos de la dependencia física y psicológica.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689667000,
    "isBase": true
  },
  {
    "id": "base_t35_1",
    "tema": 35,
    "bloque": "B",
    "enunciado": "La definición clásica de «Desarrollo Sostenible» («satisfacer las necesidades del presente sin comprometer la capacidad de las futuras generaciones...») procede de:",
    "opciones": [
      "El Informe Brundtland (ONU, 1987).",
      "El Protocolo de Kioto (1997).",
      "La Cumbre de París (2015)."
    ],
    "correcta": 0,
    "ref": "Informe Brundtland (1987)",
    "exp": "El informe 'Nuestro Futuro Común' presidido por Gro Harlem Brundtland consolidó este concepto en 1987.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689668000,
    "isBase": true
  },
  {
    "id": "base_t35_2",
    "tema": 35,
    "bloque": "B",
    "enunciado": "¿Cuántos Objetivos de Desarrollo Sostenible (ODS) componen la Agenda 2030 aprobada por la Asamblea General de la ONU en 2015?",
    "opciones": [
      "17 objetivos.",
      "12 objetivos.",
      "20 objetivos."
    ],
    "correcta": 0,
    "ref": "Agenda 2030 ONU",
    "exp": "La Agenda 2030 consta de 17 Objetivos de Desarrollo Sostenible (ODS) y 169 metas.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689669000,
    "isBase": true
  },
  {
    "id": "base_t36_1",
    "tema": 36,
    "bloque": "B",
    "enunciado": "Según la RAE, un verbo «incoativo» es aquel que:",
    "opciones": [
      "Indica el comienzo de una acción o estado (ej. amanecer, florecer).",
      "Carece de complemento directo.",
      "Solo se conjuga en tercera persona del singular."
    ],
    "correcta": 0,
    "ref": "NGLE / DLE (RAE)",
    "exp": "Incoativo indica inicio de acción; intransitivo carece de CD; impersonal/unipersonal solo usa 3.ª persona.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689670000,
    "isBase": true
  },
  {
    "id": "base_t36_2",
    "tema": 36,
    "bloque": "B",
    "enunciado": "¿En cuál de las siguientes oraciones está correctamente empleada la palabra «porqué»?",
    "opciones": [
      "No comprendo el porqué de su recurso.",
      "¿Porqué no acudió al llamamiento?",
      "Declaró porqué quiso colaborar."
    ],
    "correcta": 0,
    "ref": "DPD (RAE)",
    "exp": "«Porqué» (junto y con tilde) es sustantivo masculino equivalente a «motivo» o «causa» y suele ir precedido de artículo o determinante.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689671000,
    "isBase": true
  },
  {
    "id": "base_t37_1",
    "tema": 37,
    "bloque": "B",
    "enunciado": "Conforme a la Ortografía de la Lengua Española (OLE 2010), ¿qué serie está escrita correctamente?",
    "opciones": [
      "Guion, truhan, solo (sin tilde), exministro.",
      "Guión, truhán, sólo, ex-ministro.",
      "Guion, truhán, solo, ex ministro."
    ],
    "correcta": 0,
    "ref": "OLE 2010 (RAE)",
    "exp": "Guion y truhan son monosílabos a efectos ortográficos (sin tilde); el prefijo ex- se escribe unido si precede a una sola palabra.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689672000,
    "isBase": true
  },
  {
    "id": "base_t37_2",
    "tema": 37,
    "bloque": "B",
    "enunciado": "Señale la oración escrita de forma léxica y ortográficamente CORRECTA según la RAE:",
    "opciones": [
      "El juez le infligió una dura condena por infringir la ley.",
      "El juez le infringió una dura condena por infligir la ley.",
      "Tras el incendio sufrió graves daños por inalación de humo."
    ],
    "correcta": 0,
    "ref": "DLE (RAE)",
    "exp": "«Infligir» significa imponer un castigo o causar daño; «infringir» es quebrantar una ley o norma. «Inhalación» lleva hache intercalada.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689673000,
    "isBase": true
  },
  {
    "id": "base_t38_1",
    "tema": 38,
    "bloque": "C",
    "enunciado": "En la arquitectura de un Sistema Operativo, el núcleo central que gestiona directamente la CPU, la memoria RAM y el hardware en modo privilegiado es:",
    "opciones": [
      "El Kernel.",
      "El Shell.",
      "El Spooler."
    ],
    "correcta": 0,
    "ref": "Tema 38 - Sistemas Operativos",
    "exp": "El Kernel es el núcleo del sistema operativo; el Shell es el intérprete de comandos que comunica al usuario con el núcleo.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689674000,
    "isBase": true
  },
  {
    "id": "base_t38_2",
    "tema": 38,
    "bloque": "C",
    "enunciado": "En sistemas Windows, ¿qué sistema de archivos admite archivos superiores a 4 GB, permisos ACL avanzados y cifrado EFS?",
    "opciones": [
      "NTFS.",
      "FAT32.",
      "FAT16."
    ],
    "correcta": 0,
    "ref": "Tema 38 - Sistemas Operativos",
    "exp": "FAT32 tiene una limitación máxima de 4 GB por archivo individual; NTFS supera ese límite e incorpora seguridad y journaling.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689675000,
    "isBase": true
  },
  {
    "id": "base_t39_1",
    "tema": 39,
    "bloque": "C",
    "enunciado": "¿Qué capa del Modelo OSI se encarga del direccionamiento lógico (IP) y del encaminamiento o enrutamiento de paquetes entre redes?",
    "opciones": [
      "Capa 3 (Red).",
      "Capa 2 (Enlace de datos).",
      "Capa 4 (Transporte)."
    ],
    "correcta": 0,
    "ref": "Modelo OSI - ISO/IEC 7498",
    "exp": "Capa 2: tramas/MAC/switch; Capa 3: paquetes/IP/router; Capa 4: segmentos/TCP-UDP.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689676000,
    "isBase": true
  },
  {
    "id": "base_t39_2",
    "tema": 39,
    "bloque": "C",
    "enunciado": "¿Qué puerto TCP estándar utiliza el protocolo HTTPS para navegación web cifrada?",
    "opciones": [
      "Puerto 443.",
      "Puerto 80.",
      "Puerto 22."
    ],
    "correcta": 0,
    "ref": "Tema 39 - Protocolos TCP/IP",
    "exp": "HTTPS = 443; HTTP = 80; SSH = 22; DNS = 53; FTP = 21.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689677000,
    "isBase": true
  },
  {
    "id": "base_t40_1",
    "tema": 40,
    "bloque": "C",
    "enunciado": "La disciplina de inteligencia que recopila y analiza información procedente de fuentes públicas o abiertas (prensa, redes sociales, registros públicos) se denomina:",
    "opciones": [
      "OSINT.",
      "HUMINT.",
      "SIGINT."
    ],
    "correcta": 0,
    "ref": "Tema 40 - Inteligencia",
    "exp": "OSINT (Open Source Intelligence); HUMINT (fuentes humanas); SIGINT (inteligencia de señales).",
    "fuente": "Base Edupol 2026",
    "ts": 1735689678000,
    "isBase": true
  },
  {
    "id": "base_t40_2",
    "tema": 40,
    "bloque": "C",
    "enunciado": "¿Cuál es la secuencia correcta de las cuatro fases del Ciclo de Inteligencia?",
    "opciones": [
      "Dirección, Obtención, Elaboración y Difusión.",
      "Obtención, Clasificación, Cifrado y Destrucción.",
      "Planificación, Detención, Archivo y Difusión."
    ],
    "correcta": 0,
    "ref": "Tema 40 - Ciclo de Inteligencia",
    "exp": "El ciclo clásico consta de 4 fases continuas: Dirección, Obtención, Elaboración (análisis) y Difusión.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689679000,
    "isBase": true
  },
  {
    "id": "base_t41_1",
    "tema": 41,
    "bloque": "C",
    "enunciado": "El tipo de malware que cifra los archivos del equipo infectado impidiendo su acceso y exige un rescate económico a cambio de la clave de descifrado es:",
    "opciones": [
      "Ransomware.",
      "Adware.",
      "Rootkit."
    ],
    "correcta": 0,
    "ref": "Tema 41 - Ciberdelincuencia",
    "exp": "El ransomware secuestra datos o sistemas mediante cifrado; en el argot policial también se referencia como 'blocker'.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689680000,
    "isBase": true
  },
  {
    "id": "base_t41_2",
    "tema": 41,
    "bloque": "C",
    "enunciado": "El ataque de ingeniería social altamente dirigido y personalizado contra una víctima o empresa concreta tras estudiar sus hábitos se conoce como:",
    "opciones": [
      "Spear phishing.",
      "Smishing masivo.",
      "DoS."
    ],
    "correcta": 0,
    "ref": "Tema 41 - Ciberdelincuencia",
    "exp": "Spear phishing adapta el engaño a un objetivo específico (el smishing usa SMS y el vishing llamadas telefónicas).",
    "fuente": "Base Edupol 2026",
    "ts": 1735689681000,
    "isBase": true
  },
  {
    "id": "base_t42_1",
    "tema": 42,
    "bloque": "C",
    "enunciado": "Según el art. 3 del Reglamento de Armas (RD 137/1993), las armas de fuego cortas (pistolas y revólveres) pertenecen a la:",
    "opciones": [
      "1.ª Categoría.",
      "2.ª Categoría.",
      "3.ª Categoría."
    ],
    "correcta": 0,
    "ref": "Art. 3 RD 137/1993",
    "exp": "1.ª Categoría = armas de fuego cortas; 2.ª = armas largas para vigilancia y caza mayor; 3.ª = escopetas y tiro deportivo.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689682000,
    "isBase": true
  },
  {
    "id": "base_t42_2",
    "tema": 42,
    "bloque": "C",
    "enunciado": "Conforme al art. 1.2.a del Reglamento de Armas (modif. por RD 726/2020), son componentes esenciales de un arma de fuego corta:",
    "opciones": [
      "El armazón, el cañón, el tambor y la corredera o el cerrojo.",
      "Únicamente el cañón y la empuñadura.",
      "La culata, el cargador y la mira óptica."
    ],
    "correcta": 0,
    "ref": "Art. 1.2.a RD 137/1993",
    "exp": "Son componentes esenciales de armas cortas: armazón, cañón, tambor y corredera o cerrojo.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689683000,
    "isBase": true
  },
  {
    "id": "base_t43_1",
    "tema": 43,
    "bloque": "C",
    "enunciado": "De acuerdo con la Orden PCI/810/2018 y el Anexo XI del Reglamento General de Vehículos, la señal luminosa V-1 de todos los vehículos prioritarios en España emite luz de color:",
    "opciones": [
      "Azul.",
      "Amarillo auto.",
      "Rojo y azul alterno."
    ],
    "correcta": 0,
    "ref": "Anexo XI RGV (Orden PCI/810/2018)",
    "exp": "Todos los vehículos prioritarios (policía, bomberos, protección civil y asistencia sanitaria) utilizan señal luminosa V-1 azul.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689684000,
    "isBase": true
  },
  {
    "id": "base_t43_2",
    "tema": 43,
    "bloque": "C",
    "enunciado": "Según el art. 68.1 del Reglamento General de Circulación (RD 1428/2003), los conductores de vehículos prioritarios en servicio urgente:",
    "opciones": [
      "Deberán respetar siempre las órdenes y señales de los agentes de la circulación.",
      "Están exentos de obedecer las órdenes de los agentes de tráfico.",
      "No necesitan advertir su presencia con señales luminosas ni acústicas."
    ],
    "correcta": 0,
    "ref": "Art. 68.1 RD 1428/2003",
    "exp": "Aunque pueden dejar de cumplir ciertas normas bajo su exclusiva responsabilidad, siempre deben respetar las órdenes de los agentes.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689685000,
    "isBase": true
  },
  {
    "id": "base_t44_1",
    "tema": 44,
    "bloque": "C",
    "enunciado": "¿Cuál de los siguientes elementos pertenece a la SEGURIDAD ACTIVA (o primaria) de un vehículo?",
    "opciones": [
      "Frenos ABS y control electrónico de estabilidad ESP.",
      "Airbags frontales y cinturón de seguridad con pretensor.",
      "Reposacabezas y carrocería de deformación programada."
    ],
    "correcta": 0,
    "ref": "Tema 44 - Seguridad Vial",
    "exp": "Seguridad activa evita que ocurra el accidente (frenos, ABS, ESP, neumáticos, dirección); seguridad pasiva minimiza lesiones tras el impacto.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689686000,
    "isBase": true
  },
  {
    "id": "base_t44_2",
    "tema": 44,
    "bloque": "C",
    "enunciado": "El sistema obligatorio en vehículos nuevos en la UE denominado «EDR» (Event Data Recorder) consiste en:",
    "opciones": [
      "Una «caja negra» que registra parámetros técnicos previos, durante y posteriores a un siniestro vial.",
      "Un sensor de lluvia automático.",
      "Un sistema de pago automático en peajes."
    ],
    "correcta": 0,
    "ref": "Reglamento (UE) 2019/2144",
    "exp": "El EDR recaba datos técnicos anónimos para investigar y esclarecer las causas de los accidentes de tráfico.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689687000,
    "isBase": true
  },
  {
    "id": "base_t45_1",
    "tema": 45,
    "bloque": "C",
    "enunciado": "En la seguridad vial (trilogía factor humano, vehículo y vía), ¿qué factor interviene como causa principal en el 70 % - 90 % de los siniestros de tráfico?",
    "opciones": [
      "El factor humano.",
      "El factor vehículo.",
      "El factor vía y entorno."
    ],
    "correcta": 0,
    "ref": "Tema 45 - PRL Seguridad Vial",
    "exp": "Distracciones, velocidad inadecuada, alcohol/drogas, fatiga y somnolencia explican la gran mayoría de los accidentes.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689688000,
    "isBase": true
  },
  {
    "id": "base_t45_2",
    "tema": 45,
    "bloque": "C",
    "enunciado": "Conforme al art. 20 del Reglamento General de Circulación, la tasa máxima de alcoholemia permitida para conductores de vehículos de servicio de urgencia o prioritarios es:",
    "opciones": [
      "0,15 mg/l en aire espirado (0,3 g/l en sangre).",
      "0,25 mg/l en aire espirado (0,5 g/l en sangre).",
      "0,50 mg/l en aire espirado."
    ],
    "correcta": 0,
    "ref": "Art. 20 RD 1428/2003",
    "exp": "Los conductores profesionales, noveles y de vehículos prioritarios tienen el límite reducido de 0,15 mg/l en aire espirado.",
    "fuente": "Base Edupol 2026",
    "ts": 1735689689000,
    "isBase": true
  }
];
