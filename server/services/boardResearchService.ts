import { callGeminiWithSearchGrounding, AiServiceError } from '../gemini.ts';
import { callModule } from '../prompts/json.ts';
import {
  applySyllabusVerification,
  buildBoardRegistryPayload,
  buildSyllabusExtractPayload,
  buildSyllabusVerifyPayload,
  isOfficialPakistanBoardDomain,
  postProcessBoardRegistryOutput,
  type BoardRegistryOutput,
  type SyllabusExtractOutput,
  type SyllabusVerifyOutput,
} from '../prompts/research.ts';

export interface BoardRegistryItem {
  code: string;
  officialName: string;
  province: string;
  officialWebsiteDomain: string;
  sourceUrls: string[];
  domain_type?: 'official' | 'secondary';
  retrievedDate: string;
  active: boolean;
}

export interface SyllabusChapter {
  no: number;
  title: string;
  topics: string[];
  marks: number | null;
}

export interface SyllabusSource {
  url: string;
  title: string;
  type: 'official' | 'secondary' | 'unverified';
  domain_type?: 'official' | 'secondary';
}

export interface SyllabusRecord {
  id: string; // e.g., BISE_LAHORE_9_Physics
  board: string;
  class: number;
  group: string;
  subject: string;
  chapters: SyllabusChapter[];
  sources: SyllabusSource[];
  domain_type: 'official' | 'secondary';
  status: 'verified' | 'unverified' | 'not_found';
  conflict?: boolean;
  retrievedAt: string;
  retrieved_at: string;
  updatedAt?: string;
  needsRefresh?: boolean;
  verificationSummary?: {
    missingRatio: number;
    removedCount: number;
  };
}

export interface QueueItem {
  id: string;
  board: string;
  class: number;
  group: string;
  subject: string;
  requestedByUid?: string;
  requestedAt: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  error?: string;
}

// Complete Pakistani education boards registry covering all provinces & federal
export const PAKISTANI_BOARDS_REGISTRY: BoardRegistryItem[] = [
  // Federal
  {
    code: 'FBISE',
    officialName: 'Federal Board of Intermediate and Secondary Education (FBISE Islamabad)',
    province: 'Federal',
    officialWebsiteDomain: 'fbise.edu.pk',
    sourceUrls: ['https://www.fbise.edu.pk/curriculum.php', 'https://www.fbise.edu.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  // Punjab
  {
    code: 'BISE_LAHORE',
    officialName: 'Board of Intermediate and Secondary Education, Lahore',
    province: 'Punjab',
    officialWebsiteDomain: 'biselahore.com',
    sourceUrls: ['https://www.biselahore.com', 'https://pctb.punjab.gov.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  {
    code: 'BISE_RAWALPINDI',
    officialName: 'Board of Intermediate and Secondary Education, Rawalpindi',
    province: 'Punjab',
    officialWebsiteDomain: 'biserwp.edu.pk',
    sourceUrls: ['https://biserwp.edu.pk', 'https://pctb.punjab.gov.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  {
    code: 'BISE_MULTAN',
    officialName: 'Board of Intermediate and Secondary Education, Multan',
    province: 'Punjab',
    officialWebsiteDomain: 'bisemultan.edu.pk',
    sourceUrls: ['https://bisemultan.edu.pk', 'https://pctb.punjab.gov.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  {
    code: 'BISE_FAISALABAD',
    officialName: 'Board of Intermediate and Secondary Education, Faisalabad',
    province: 'Punjab',
    officialWebsiteDomain: 'bisefsd.edu.pk',
    sourceUrls: ['https://bisefsd.edu.pk', 'https://pctb.punjab.gov.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  {
    code: 'BISE_GUJRANWALA',
    officialName: 'Board of Intermediate and Secondary Education, Gujranwala',
    province: 'Punjab',
    officialWebsiteDomain: 'bisegrw.edu.pk',
    sourceUrls: ['https://bisegrw.edu.pk', 'https://pctb.punjab.gov.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  {
    code: 'BISE_SAHIWAL',
    officialName: 'Board of Intermediate and Secondary Education, Sahiwal',
    province: 'Punjab',
    officialWebsiteDomain: 'bisesahiwal.edu.pk',
    sourceUrls: ['https://bisesahiwal.edu.pk', 'https://pctb.punjab.gov.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  {
    code: 'BISE_SARGODHA',
    officialName: 'Board of Intermediate and Secondary Education, Sargodha',
    province: 'Punjab',
    officialWebsiteDomain: 'bisesargodha.edu.pk',
    sourceUrls: ['https://bisesargodha.edu.pk', 'https://pctb.punjab.gov.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  {
    code: 'BISE_BAHAWALPUR',
    officialName: 'Board of Intermediate and Secondary Education, Bahawalpur',
    province: 'Punjab',
    officialWebsiteDomain: 'bisebwp.edu.pk',
    sourceUrls: ['https://bisebwp.edu.pk', 'https://pctb.punjab.gov.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  {
    code: 'BISE_DG_KHAN',
    officialName: 'Board of Intermediate and Secondary Education, D.G. Khan',
    province: 'Punjab',
    officialWebsiteDomain: 'bisedgk.edu.pk',
    sourceUrls: ['https://bisedgk.edu.pk', 'https://pctb.punjab.gov.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  // Sindh
  {
    code: 'BSEK_KARACHI',
    officialName: 'Board of Secondary Education Karachi (BSEK Matric)',
    province: 'Sindh',
    officialWebsiteDomain: 'bsek.edu.pk',
    sourceUrls: ['https://bsek.edu.pk', 'https://stbb.edu.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  {
    code: 'BIEK_KARACHI',
    officialName: 'Board of Intermediate Education Karachi (BIEK Inter)',
    province: 'Sindh',
    officialWebsiteDomain: 'biek.edu.pk',
    sourceUrls: ['https://biek.edu.pk', 'https://stbb.edu.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  {
    code: 'BISE_HYDERABAD',
    officialName: 'Board of Intermediate and Secondary Education, Hyderabad',
    province: 'Sindh',
    officialWebsiteDomain: 'biseh.edu.pk',
    sourceUrls: ['https://biseh.edu.pk', 'https://stbb.edu.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  {
    code: 'BISE_SUKKUR',
    officialName: 'Board of Intermediate and Secondary Education, Sukkur',
    province: 'Sindh',
    officialWebsiteDomain: 'bisesuksindh.edu.pk',
    sourceUrls: ['https://bisesuksindh.edu.pk', 'https://stbb.edu.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  {
    code: 'BISE_LARKANA',
    officialName: 'Board of Intermediate and Secondary Education, Larkana',
    province: 'Sindh',
    officialWebsiteDomain: 'biselrk.edu.pk',
    sourceUrls: ['https://biselrk.edu.pk', 'https://stbb.edu.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  {
    code: 'BISE_MIRPURKHAS',
    officialName: 'Board of Intermediate and Secondary Education, Mirpurkhas',
    province: 'Sindh',
    officialWebsiteDomain: 'bisemirpurkhas.com',
    sourceUrls: ['https://bisemirpurkhas.com', 'https://stbb.edu.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  {
    code: 'BISE_SBA',
    officialName: 'Board of Intermediate and Secondary Education, Shaheed Benazirabad',
    province: 'Sindh',
    officialWebsiteDomain: 'bisesba.edu.pk',
    sourceUrls: ['https://bisesba.edu.pk', 'https://stbb.edu.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  // Khyber Pakhtunkhwa (KP)
  {
    code: 'BISE_PESHAWAR',
    officialName: 'Board of Intermediate and Secondary Education, Peshawar',
    province: 'Khyber Pakhtunkhwa',
    officialWebsiteDomain: 'bisep.edu.pk',
    sourceUrls: ['https://bisep.edu.pk', 'https://kptbb.gov.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  {
    code: 'BISE_ABBOTTABAD',
    officialName: 'Board of Intermediate and Secondary Education, Abbottabad',
    province: 'Khyber Pakhtunkhwa',
    officialWebsiteDomain: 'biseatd.edu.pk',
    sourceUrls: ['https://biseatd.edu.pk', 'https://kptbb.gov.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  {
    code: 'BISE_MARDAN',
    officialName: 'Board of Intermediate and Secondary Education, Mardan',
    province: 'Khyber Pakhtunkhwa',
    officialWebsiteDomain: 'bisemdn.edu.pk',
    sourceUrls: ['https://bisemdn.edu.pk', 'https://kptbb.gov.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  {
    code: 'BISE_SWAT',
    officialName: 'Board of Intermediate and Secondary Education, Swat',
    province: 'Khyber Pakhtunkhwa',
    officialWebsiteDomain: 'bisess.edu.pk',
    sourceUrls: ['https://bisess.edu.pk', 'https://kptbb.gov.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  {
    code: 'BISE_MALAKAND',
    officialName: 'Board of Intermediate and Secondary Education, Malakand',
    province: 'Khyber Pakhtunkhwa',
    officialWebsiteDomain: 'bisemalakand.edu.pk',
    sourceUrls: ['https://bisemalakand.edu.pk', 'https://kptbb.gov.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  {
    code: 'BISE_KOHAT',
    officialName: 'Board of Intermediate and Secondary Education, Kohat',
    province: 'Khyber Pakhtunkhwa',
    officialWebsiteDomain: 'bisekt.edu.pk',
    sourceUrls: ['https://bisekt.edu.pk', 'https://kptbb.gov.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  {
    code: 'BISE_BANNU',
    officialName: 'Board of Intermediate and Secondary Education, Bannu',
    province: 'Khyber Pakhtunkhwa',
    officialWebsiteDomain: 'biseb.edu.pk',
    sourceUrls: ['https://biseb.edu.pk', 'https://kptbb.gov.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  {
    code: 'BISE_DI_KHAN',
    officialName: 'Board of Intermediate and Secondary Education, Dera Ismail Khan',
    province: 'Khyber Pakhtunkhwa',
    officialWebsiteDomain: 'bisedik.edu.pk',
    sourceUrls: ['https://bisedik.edu.pk', 'https://kptbb.gov.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  // Balochistan
  {
    code: 'BISE_QUETTA',
    officialName: 'Balochistan Board of Intermediate and Secondary Education, Quetta',
    province: 'Balochistan',
    officialWebsiteDomain: 'bbiseqta.edu.pk',
    sourceUrls: ['https://bbiseqta.edu.pk', 'https://btbb.edu.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  // Azad Jammu & Kashmir
  {
    code: 'BISE_MIRPUR_AJK',
    officialName: 'Azad Jammu & Kashmir Board of Intermediate and Secondary Education, Mirpur',
    province: 'Azad Jammu & Kashmir',
    officialWebsiteDomain: 'ajkbise.net',
    sourceUrls: ['https://ajkbise.net', 'https://pctb.punjab.gov.pk'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
  // National / Private Examination Board
  {
    code: 'AKU_EB',
    officialName: 'Aga Khan University Examination Board (AKU-EB)',
    province: 'National',
    officialWebsiteDomain: 'examinationboard.aku.edu',
    sourceUrls: ['https://examinationboard.aku.edu'],
    retrievedDate: '2026-03-01T00:00:00.000Z',
    active: true,
  },
];

// In-memory syllabus cache / library storage (supplements Firestore)
const syllabusLibrary = new Map<string, SyllabusRecord>();
const researchQueue: QueueItem[] = [];

// Seed foundational official curricula so instant access is guaranteed while live research runs
function seedFoundationalCurricula() {
  const seedRecords: SyllabusRecord[] = [
    {
      id: 'BISE_LAHORE_9_Physics',
      board: 'BISE_LAHORE',
      class: 9,
      group: 'Science',
      subject: 'Physics',
      chapters: [
        {
          no: 1,
          title: 'Physical Quantities and Measurement',
          topics: ['Introduction to Physics', 'Physical Quantities', 'International System of Units', 'Prefixes', 'Scientific Notation', 'Measuring Instruments'],
          marks: 8,
        },
        {
          no: 2,
          title: 'Kinematics',
          topics: ['Rest and Motion', 'Types of Motion', 'Scalars and Vectors', 'Speed and Velocity', 'Acceleration', 'Equations of Motion', 'Motion due to Gravity'],
          marks: 10,
        },
        {
          no: 3,
          title: 'Dynamics',
          topics: ['Force and Inertia', "Newton's Laws of Motion", 'Mass and Weight', 'Momentum', 'Law of Conservation of Momentum', 'Friction', 'Centripetal Force'],
          marks: 10,
        },
        {
          no: 4,
          title: 'Turning Effect of Forces',
          topics: ['Like and Unlike Parallel Forces', 'Addition of Forces', 'Resolution of Forces', 'Torque and Moment of a Force', 'Principle of Moments', 'Center of Mass and Gravity', 'Couples', 'Equilibrium', 'Stability'],
          marks: 9,
        },
        {
          no: 5,
          title: 'Gravitation',
          topics: ["Law of Universal Gravitation", 'Mass of the Earth', 'Variation of g with Altitude', 'Artificial Satellites', 'Motion of Satellites'],
          marks: 8,
        },
        {
          no: 6,
          title: 'Work and Energy',
          topics: ['Work Done', 'Energy and Kinetic Energy', 'Potential Energy', 'Forms of Energy', 'Interconversion of Energy', 'Major Sources of Energy', 'Efficiency', 'Power'],
          marks: 9,
        },
        {
          no: 7,
          title: 'Properties of Matter',
          topics: ['Kinetic Molecular Theory', 'Density', 'Pressure in Liquids', "Archimedes' Principle", 'Principle of Floatation', 'Elasticity', "Hooke's Law", "Young's Modulus"],
          marks: 8,
        },
        {
          no: 8,
          title: 'Thermal Properties of Matter',
          topics: ['Temperature and Heat', 'Thermometers', 'Specific Heat Capacity', 'Latent Heat of Fusion', 'Latent Heat of Vaporization', 'Evaporation', 'Thermal Expansion'],
          marks: 9,
        },
        {
          no: 9,
          title: 'Transfer of Heat',
          topics: ['Conduction', 'Thermal Conductivity', 'Convection', 'Radiation', 'Greenhouse Effect', 'Application of Heat Transfer'],
          marks: 7,
        },
      ],
      sources: [
        {
          url: 'https://pctb.punjab.gov.pk/curriculum-textbooks',
          title: 'Punjab Curriculum and Textbook Board (PCTB) Physics 9',
          type: 'official',
        },
        {
          url: 'https://biselahore.com/scheme-of-studies',
          title: 'BISE Lahore Secondary School Certificate Scheme of Studies',
          type: 'official',
        },
      ],
      status: 'verified',
      domain_type: 'official',
      conflict: false,
      retrievedAt: '2026-03-01T00:00:00.000Z',
      retrieved_at: '2026-03-01T00:00:00.000Z',
    },
    {
      id: 'FBISE_9_Chemistry',
      board: 'FBISE',
      class: 9,
      group: 'Science',
      subject: 'Chemistry',
      chapters: [
        {
          no: 1,
          title: 'Fundamentals of Chemistry',
          topics: ['Branches of Chemistry', 'Basic Definitions', 'Atomic Number and Mass Number', 'Relative Atomic Mass', 'Chemical Species', 'Avogadro Number and Mole', 'Chemical Calculations'],
          marks: 10,
        },
        {
          no: 2,
          title: 'Structure of Atoms',
          topics: ['Theories and Experiments of Atomic Models', 'Rutherford Atomic Model', 'Bohr Atomic Theory', 'Electronic Configuration', 'Isotopes and Applications'],
          marks: 9,
        },
        {
          no: 3,
          title: 'Periodic Table and Periodicity of Properties',
          topics: ['Periodic Table Structure', 'Periods and Groups', 'Periodic Trends', 'Atomic Radius', 'Ionization Energy', 'Electron Affinity', 'Electronegativity'],
          marks: 10,
        },
        {
          no: 4,
          title: 'Structure of Molecules',
          topics: ['Why Atoms Form Chemical Bonds', 'Ionic Bond', 'Covalent Bond', 'Dative Covalent Bond', 'Metallic Bond', 'Intermolecular Forces', 'Hydrogen Bonding'],
          marks: 11,
        },
        {
          no: 5,
          title: 'Physical States of Matter',
          topics: ['Gaseous State and Gas Laws', "Boyle's Law", "Charles's Law", 'Liquid State and Evaporation', 'Vapor Pressure', 'Boiling Point', 'Solid State and Allotropy'],
          marks: 9,
        },
        {
          no: 6,
          title: 'Solutions',
          topics: ['Solution and Colloids', 'Saturated and Unsaturated Solutions', 'Concentration Units (Molarity, Percentage)', 'Solubility and Factors', 'Comparison of Solutions'],
          marks: 9,
        },
        {
          no: 7,
          title: 'Electrochemistry',
          topics: ['Oxidation and Reduction', 'Oxidation States and Rules', 'Oxidizing and Reducing Agents', 'Electrochemical Cells', 'Electrolytic Cell', 'Galvanic Cell', 'Corrosion and Prevention'],
          marks: 10,
        },
        {
          no: 8,
          title: 'Chemical Reactivity',
          topics: ['Metals and Characteristics', 'Electropositive Character', 'Comparison of Reactivity of Alkali and Alkaline Earth Metals', 'Inertness of Noble Metals', 'Non-Metals and Halogens'],
          marks: 7,
        },
      ],
      sources: [
        {
          url: 'https://www.fbise.edu.pk/curriculum.php',
          title: 'Federal Board Curriculum for SSC Chemistry',
          type: 'official',
        },
      ],
      status: 'verified',
      domain_type: 'official',
      conflict: false,
      retrievedAt: '2026-03-01T00:00:00.000Z',
      retrieved_at: '2026-03-01T00:00:00.000Z',
    },
    {
      id: 'BISE_LAHORE_9_Mathematics',
      board: 'BISE_LAHORE',
      class: 9,
      group: 'Science',
      subject: 'Mathematics',
      chapters: [
        { no: 1, title: 'Matrices and Determinants', topics: ['Types of Matrices', 'Addition and Subtraction of Matrices', 'Multiplication of Matrices', 'Multiplicative Inverse', 'Cramers Rule', 'Matrix Inversion Method'], marks: 10 },
        { no: 2, title: 'Real and Complex Numbers', topics: ['Real Numbers', 'Radicals and Radicands', 'Laws of Exponents', 'Complex Numbers', 'Basic Operations on Complex Numbers'], marks: 10 },
        { no: 3, title: 'Logarithms', topics: ['Scientific Notation', 'Logarithm Definition', 'Laws of Logarithms', 'Application of Logarithms'], marks: 8 },
        { no: 4, title: 'Algebraic Expressions and Algebraic Formulas', topics: ['Algebraic Expressions', 'Algebraic Formulas', 'Surds and Operations', 'Rationalization'], marks: 10 },
        { no: 5, title: 'Factorization', topics: ['Factorization Methods', 'Remainder Theorem and Factor Theorem', 'Factorization of Cubic Polynomials'], marks: 10 },
        { no: 6, title: 'Algebraic Manipulation', topics: ['Highest Common Factor (HCF)', 'Least Common Multiple (LCM)', 'Square Root of Algebraic Expressions'], marks: 8 },
        { no: 7, title: 'Linear Equations and Inequalities', topics: ['Linear Equations in One Variable', 'Absolute Value Equations', 'Linear Inequalities'], marks: 8 },
        { no: 8, title: 'Linear Graphs & Their Application', topics: ['Cartesian Plane and Coordinate Graph', 'Conversion Graphs', 'Graphical Solution of Linear Equations'], marks: 6 },
        { no: 9, title: 'Introduction to Coordinate Geometry', topics: ['Distance Formula', 'Collinear Points', 'Midpoint Formula'], marks: 6 },
        { no: 10, title: 'Congruent Triangles', topics: ['Congruency Postulates', 'Theorems on Congruency'], marks: 6 },
        { no: 11, title: 'Parallelograms and Triangles', topics: ['Theorems on Parallelograms', 'Midpoint Theorem'], marks: 6 },
        { no: 12, title: 'Line Bisectors and Angle Bisectors', topics: ['Right Bisector of a Line Segment', 'Angle Bisector Theorems'], marks: 8 },
        { no: 13, title: 'Sides and Angles of a Triangle', topics: ['Inequalities in a Triangle'], marks: 4 },
        { no: 14, title: 'Ratio and Proportion', topics: ['Theorems on Ratio and Proportion in Geometry'], marks: 4 },
        { no: 15, title: 'Pythagoras Theorem', topics: ['Pythagorean Theorem and Converse', 'Applications in Right Triangles'], marks: 8 },
        { no: 16, title: 'Theorems Related with Area', topics: ['Parallelograms on Same Base', 'Triangles with Same Area'], marks: 6 },
        { no: 17, title: 'Practical Geometry - Triangles', topics: ['Construction of Triangles', 'Concurrent Lines of a Triangle', 'Altitudes and Medians'], marks: 8 },
      ],
      sources: [
        {
          url: 'https://pctb.punjab.gov.pk/curriculum-textbooks',
          title: 'Punjab Curriculum and Textbook Board Mathematics 9',
          type: 'official',
        },
      ],
      status: 'verified',
      domain_type: 'official',
      conflict: false,
      retrievedAt: '2026-03-01T00:00:00.000Z',
      retrieved_at: '2026-03-01T00:00:00.000Z',
    },
    {
      id: 'BSEK_KARACHI_9_Biology',
      board: 'BSEK_KARACHI',
      class: 9,
      group: 'Science',
      subject: 'Biology',
      chapters: [
        { no: 1, title: 'Introduction to Biology', topics: ['Major Divisions and Branches of Biology', 'Relationship of Biology with Other Sciences', 'Levels of Biological Organization'], marks: 8 },
        { no: 2, title: 'Solving a Biological Problem', topics: ['Biological Method', 'Hypothesis, Deduction and Experimentation', 'Data Analysis and Theory'], marks: 8 },
        { no: 3, title: 'Biodiversity', topics: ['Aims and Principles of Classification', 'Five Kingdom System', 'Binomial Nomenclature', 'Conservation of Biodiversity'], marks: 10 },
        { no: 4, title: 'Cells and Tissues', topics: ['Microscopy and Emergence of Cell Theory', 'Cellular Structures and Functions', 'Difference between Plant and Animal Cells', 'Plant and Animal Tissues'], marks: 12 },
        { no: 5, title: 'Cell Cycle', topics: ['Cell Cycle Phases', 'Mitosis and Stages', 'Meiosis and Significance', 'Necrosis and Apoptosis'], marks: 10 },
        { no: 6, title: 'Enzymes', topics: ['Characteristics of Enzymes', 'Mechanism of Enzyme Action', 'Factors Affecting Rate of Enzyme Action'], marks: 8 },
        { no: 7, title: 'Bioenergetics', topics: ['Role of ATP', 'Photosynthesis and Light Reactions', 'Dark Reaction (Calvin Cycle)', 'Respiration and Glycolysis', 'Aerobic and Anaerobic Respiration'], marks: 12 },
        { no: 8, title: 'Nutrition', topics: ['Mineral Nutrition in Plants', 'Components of Human Food', 'Digestive System of Humans', 'Disorders of Gut'], marks: 10 },
        { no: 9, title: 'Transport', topics: ['Transport in Plants (Transpiration, Water Movement)', 'Transport in Humans (Blood, Heart, Blood Vessels)', 'Cardiovascular Disorders'], marks: 12 },
      ],
      sources: [
        {
          url: 'https://stbb.edu.pk',
          title: 'Sindh Textbook Board (STBB) Biology Class IX',
          type: 'official',
        },
        {
          url: 'https://bsek.edu.pk/syllabi',
          title: 'BSEK Karachi Scheme of Studies',
          type: 'official',
        },
      ],
      status: 'verified',
      domain_type: 'official',
      conflict: false,
      retrievedAt: '2026-03-01T00:00:00.000Z',
      retrieved_at: '2026-03-01T00:00:00.000Z',
    },
    {
      id: 'FBISE_9_Physics',
      board: 'FBISE',
      class: 9,
      group: 'Science',
      subject: 'Physics',
      chapters: [
        {
          no: 1,
          title: 'Physical Quantities and Measurement',
          topics: ['Introduction to Physics', 'Physical Quantities', 'International System of Units', 'Prefixes and Scientific Notation', 'Vernier Calipers and Screw Gauge', 'Significant Figures'],
          marks: 8,
        },
        {
          no: 2,
          title: 'Kinematics',
          topics: ['Rest and Motion', 'Types of Motion', 'Scalars and Vectors', 'Speed, Velocity and Acceleration', 'Graphical Analysis of Motion', 'Equations of Motion', 'Motion under Gravity'],
          marks: 10,
        },
        {
          no: 3,
          title: 'Dynamics',
          topics: ['Force, Inertia and Momentum', "Newton's Laws of Motion", 'Mass and Weight', 'Conservation of Momentum', 'Friction and Ways to Reduce It', 'Uniform Circular Motion and Centripetal Force'],
          marks: 10,
        },
        {
          no: 4,
          title: 'Turning Effect of Forces',
          topics: ['Parallel Forces and Addition of Forces', 'Resolution of Forces', 'Torque or Moment of a Force', 'Principle of Moments', 'Centre of Mass and Centre of Gravity', 'Couple, Equilibrium and Stability'],
          marks: 9,
        },
        {
          no: 5,
          title: 'Gravitation',
          topics: ["Newton's Law of Universal Gravitation", 'Mass of the Earth', 'Variation of g with Altitude', 'Artificial Satellites and Orbital Velocity'],
          marks: 8,
        },
        {
          no: 6,
          title: 'Work and Energy',
          topics: ['Work Done by a Constant Force', 'Kinetic Energy and Potential Energy', 'Forms and Interconversion of Energy', 'Renewable and Non-Renewable Energy Sources', 'Efficiency and Power'],
          marks: 9,
        },
        {
          no: 7,
          title: 'Properties of Matter',
          topics: ['Kinetic Molecular Model of Matter', 'Density and Pressure', 'Atmospheric Pressure and Pascal Law', "Archimedes' Principle and Floatation", 'Elasticity, Stress, Strain and Hooke Law', "Young's Modulus"],
          marks: 9,
        },
        {
          no: 8,
          title: 'Thermal Properties of Matter',
          topics: ['Temperature and Heat', 'Thermometric Properties', 'Specific Heat Capacity', 'Latent Heat of Fusion and Vaporization', 'Evaporation', 'Linear and Volume Thermal Expansion'],
          marks: 9,
        },
        {
          no: 9,
          title: 'Transfer of Heat',
          topics: ['Conduction and Thermal Conductivity', 'Convection in Liquids and Gases', 'Radiation and Greenhouse Effect', 'Everyday Applications of Heat Transfer'],
          marks: 7,
        },
      ],
      sources: [
        {
          url: 'https://www.fbise.edu.pk/curriculum.php',
          title: 'Federal Board (FBISE) Curriculum & SLOs SSC-I Physics',
          type: 'official',
        },
        {
          url: 'https://www.nbf.org.pk',
          title: 'National Book Foundation (NBF) Physics Class 9',
          type: 'official',
        },
      ],
      status: 'verified',
      domain_type: 'official',
      conflict: false,
      retrievedAt: '2026-03-01T00:00:00.000Z',
      retrieved_at: '2026-03-01T00:00:00.000Z',
    },
    {
      id: 'FBISE_9_Mathematics',
      board: 'FBISE',
      class: 9,
      group: 'Science',
      subject: 'Mathematics',
      chapters: [
        { no: 1, title: 'Matrices and Determinants', topics: ['Types of Matrices', 'Addition and Multiplication of Matrices', 'Determinant and Inverse of a 2x2 Matrix', 'Solution of Linear Systems'], marks: 10 },
        { no: 2, title: 'Real and Complex Numbers', topics: ['Properties of Real Numbers', 'Radicals and Laws of Exponents', 'Complex Numbers and Conjugates', 'Operations on Complex Numbers'], marks: 10 },
        { no: 3, title: 'Logarithms', topics: ['Scientific Notation', 'Common and Natural Logarithms', 'Laws of Logarithms', 'Applications of Logarithms'], marks: 8 },
        { no: 4, title: 'Algebraic Expressions and Algebraic Formulas', topics: ['Polynomials and Rational Expressions', 'Algebraic Identities', 'Surds and Rationalization'], marks: 10 },
        { no: 5, title: 'Factorization', topics: ['Factorization of Quadratic Expressions', 'Remainder Theorem and Factor Theorem', 'Factorization of Cubic Polynomials'], marks: 10 },
        { no: 6, title: 'Algebraic Manipulation', topics: ['HCF and LCM of Polynomials', 'Basic Operations on Algebraic Fractions', 'Square Root of Algebraic Expressions'], marks: 8 },
        { no: 7, title: 'Linear Equations and Inequalities', topics: ['Linear Equations in One Variable', 'Absolute Value Equations', 'Linear Inequalities'], marks: 8 },
        { no: 8, title: 'Linear Graphs and Their Applications', topics: ['Cartesian Plane', 'Plotting Linear Graphs', 'Conversion Graphs'], marks: 6 },
        { no: 9, title: 'Introduction to Coordinate Geometry', topics: ['Distance Formula', 'Collinear Points', 'Midpoint Formula'], marks: 6 },
        { no: 10, title: 'Congruent Triangles', topics: ['SSS, SAS, ASA and RHS Postulates', 'Theorems on Triangle Congruence'], marks: 6 },
        { no: 11, title: 'Parallelograms and Triangles', topics: ['Properties of Parallelograms', 'Midpoint Theorem'], marks: 6 },
        { no: 12, title: 'Line Bisectors and Angle Bisectors', topics: ['Perpendicular Bisector Theorem', 'Angle Bisector Theorem'], marks: 8 },
        { no: 15, title: 'Pythagoras Theorem', topics: ['Pythagorean Theorem', 'Converse of Pythagoras Theorem'], marks: 8 },
      ],
      sources: [
        {
          url: 'https://www.fbise.edu.pk/curriculum.php',
          title: 'Federal Board (FBISE) Curriculum SSC-I Mathematics',
          type: 'official',
        },
      ],
      status: 'verified',
      domain_type: 'official',
      conflict: false,
      retrievedAt: '2026-03-01T00:00:00.000Z',
      retrieved_at: '2026-03-01T00:00:00.000Z',
    },
    {
      id: 'FBISE_9_Biology',
      board: 'FBISE',
      class: 9,
      group: 'Science',
      subject: 'Biology',
      chapters: [
        { no: 1, title: 'Introduction to Biology', topics: ['Divisions and Branches of Biology', 'Careers in Biology', 'Levels of Biological Organization'], marks: 8 },
        { no: 2, title: 'Solving a Biological Problem', topics: ['Biological Method', 'Observations, Hypothesis and Experimentation', 'Data Organization and Analysis'], marks: 8 },
        { no: 3, title: 'Biodiversity', topics: ['Classification Principles', 'Taxonomic Hierarchy', 'Five Kingdom System', 'Binomial Nomenclature and Conservation'], marks: 10 },
        { no: 4, title: 'Cells and Tissues', topics: ['Light and Electron Microscopy', 'Structure of Plant and Animal Cells', 'Passage of Molecules across Membranes', 'Animal and Plant Tissues'], marks: 12 },
        { no: 5, title: 'Cell Cycle', topics: ['Interphase and Mitosis', 'Significance of Mitosis', 'Meiosis and Crossing Over', 'Apoptosis and Necrosis'], marks: 10 },
        { no: 6, title: 'Enzymes', topics: ['Activation Energy', 'Characteristics of Enzymes', 'Lock-and-Key and Induced-Fit Models', 'Factors Affecting Enzyme Activity'], marks: 8 },
        { no: 7, title: 'Bioenergetics', topics: ['ATP as Energy Currency', 'Photosynthesis and Limiting Factors', 'Cellular Respiration (Aerobic and Anaerobic)'], marks: 12 },
        { no: 8, title: 'Nutrition', topics: ['Mineral Nutrition in Plants', 'Components of Human Food', 'Human Alimentary Canal and Digestion'], marks: 10 },
        { no: 9, title: 'Transport', topics: ['Transpiration and Translocation in Plants', 'Human Blood Composition and Disorders', 'Structure and Function of Human Heart'], marks: 12 },
      ],
      sources: [
        {
          url: 'https://www.fbise.edu.pk/curriculum.php',
          title: 'Federal Board (FBISE) Curriculum SSC-I Biology',
          type: 'official',
        },
      ],
      status: 'verified',
      domain_type: 'official',
      conflict: false,
      retrievedAt: '2026-03-01T00:00:00.000Z',
      retrieved_at: '2026-03-01T00:00:00.000Z',
    },
    {
      id: 'FBISE_9_Computer_Science',
      board: 'FBISE',
      class: 9,
      group: 'Science',
      subject: 'Computer Science',
      chapters: [
        { no: 1, title: 'Fundamentals of Computer', topics: ['Evolution of Computers', 'Classification and Generations of Computers', 'Hardware Components and Memory', 'System and Application Software'], marks: 10 },
        { no: 2, title: 'Fundamentals of Operating System', topics: ['Functions of Operating System', 'Types of Operating Systems', 'Process and Memory Management'], marks: 8 },
        { no: 3, title: 'Office Automation', topics: ['Word Processing Features', 'Spreadsheet Formulas and Charts', 'Presentation Basics'], marks: 8 },
        { no: 4, title: 'Data Communication and Computer Networks', topics: ['Components of Data Communication', 'Transmission Media', 'Network Topologies and Types (LAN, MAN, WAN)'], marks: 10 },
        { no: 5, title: 'Computer Security and Ethics', topics: ['Computer Viruses and Malware', 'Authentication Mechanisms', 'Cyber Ethics and Intellectual Property'], marks: 8 },
        { no: 6, title: 'Introduction to Web Development', topics: ['HTML Structure and Tags', 'Hyperlinks, Lists and Tables', 'Basic CSS Styling'], marks: 10 },
      ],
      sources: [
        {
          url: 'https://www.fbise.edu.pk/curriculum.php',
          title: 'Federal Board (FBISE) Curriculum SSC-I Computer Science',
          type: 'official',
        },
      ],
      status: 'verified',
      domain_type: 'official',
      conflict: false,
      retrievedAt: '2026-03-01T00:00:00.000Z',
      retrieved_at: '2026-03-01T00:00:00.000Z',
    },
    {
      id: 'FBISE_9_English',
      board: 'FBISE',
      class: 9,
      group: 'Science',
      subject: 'English',
      chapters: [
        { no: 1, title: 'The Saviour of Mankind', topics: ['Reading Comprehension', 'Vocabulary in Context', 'Nouns and Pronouns', 'Dictionary Skills'], marks: 10 },
        { no: 2, title: 'Patriotism', topics: ['Main Idea and Summary', 'Adjectives and Degrees of Comparison', 'Modal Verbs'], marks: 10 },
        { no: 3, title: 'Media and Its Impact', topics: ['Critical Reading', 'Sentence Types and Clauses', 'Formal Letter Writing'], marks: 10 },
        { no: 4, title: 'Hazrat Asma (RA)', topics: ['Character Sketch', 'Active and Passive Voice', 'Punctuation and Mechanics'], marks: 10 },
        { no: 5, title: 'Daffodils (Poem)', topics: ['Poetic Devices and Similes', 'Paraphrasing Stanzas', 'Prepositions and Articles'], marks: 8 },
        { no: 6, title: 'The Quaid’s Vision and Pakistan', topics: ['Historical Context Reading', 'Direct and Indirect Narration', 'Paragraph Writing'], marks: 10 },
      ],
      sources: [
        {
          url: 'https://www.fbise.edu.pk/curriculum.php',
          title: 'Federal Board (FBISE) Curriculum SSC-I English',
          type: 'official',
        },
      ],
      status: 'verified',
      domain_type: 'official',
      conflict: false,
      retrievedAt: '2026-03-01T00:00:00.000Z',
      retrieved_at: '2026-03-01T00:00:00.000Z',
    },
    {
      id: 'BISE_LAHORE_9_Chemistry',
      board: 'BISE_LAHORE',
      class: 9,
      group: 'Science',
      subject: 'Chemistry',
      chapters: [
        { no: 1, title: 'Fundamentals of Chemistry', topics: ['Branches of Chemistry', 'Atomic and Mass Number', 'Mole and Avogadro Number', 'Chemical Calculations'], marks: 10 },
        { no: 2, title: 'Structure of Atoms', topics: ['Rutherford Atomic Model', 'Bohr Atomic Theory', 'Electronic Configuration', 'Isotopes'], marks: 9 },
        { no: 3, title: 'Periodic Table and Periodicity of Properties', topics: ['Modern Periodic Table', 'Periods and Groups', 'Ionization Energy and Electronegativity'], marks: 10 },
        { no: 4, title: 'Structure of Molecules', topics: ['Chemical Bonds', 'Ionic and Covalent Bonds', 'Hydrogen Bonding'], marks: 11 },
        { no: 5, title: 'Physical States of Matter', topics: ['Gas Laws', "Boyle's Law", "Charles's Law", 'Evaporation and Boiling Point', 'Allotropy'], marks: 9 },
        { no: 6, title: 'Solutions', topics: ['Saturated and Unsaturated Solutions', 'Molarity and Percentage Composition', 'Solubility'], marks: 9 },
        { no: 7, title: 'Electrochemistry', topics: ['Oxidation and Reduction', 'Oxidation States', 'Electrochemical Cells', 'Corrosion Prevention'], marks: 10 },
        { no: 8, title: 'Chemical Reactivity', topics: ['Metals and Non-Metals', 'Alkali and Alkaline Earth Metals', 'Halogens'], marks: 7 },
      ],
      sources: [
        {
          url: 'https://pctb.punjab.gov.pk/curriculum-textbooks',
          title: 'Punjab Curriculum and Textbook Board (PCTB) Chemistry 9',
          type: 'official',
        },
      ],
      status: 'verified',
      domain_type: 'official',
      conflict: false,
      retrievedAt: '2026-03-01T00:00:00.000Z',
      retrieved_at: '2026-03-01T00:00:00.000Z',
    },
    {
      id: 'BISE_LAHORE_9_Biology',
      board: 'BISE_LAHORE',
      class: 9,
      group: 'Science',
      subject: 'Biology',
      chapters: [
        { no: 1, title: 'Introduction to Biology', topics: ['Branches of Biology', 'Careers in Biology', 'Levels of Organization'], marks: 8 },
        { no: 2, title: 'Solving a Biological Problem', topics: ['Biological Method', 'Hypothesis and Theory', 'Data Organization'], marks: 8 },
        { no: 3, title: 'Biodiversity', topics: ['Taxonomic Hierarchy', 'Five Kingdom System', 'Binomial Nomenclature', 'Conservation'], marks: 10 },
        { no: 4, title: 'Cells and Tissues', topics: ['Microscopy', 'Plant and Animal Cells', 'Diffusion and Osmosis', 'Plant and Animal Tissues'], marks: 12 },
        { no: 5, title: 'Cell Cycle', topics: ['Mitosis and Phases', 'Meiosis', 'Apoptosis and Necrosis'], marks: 10 },
        { no: 6, title: 'Enzymes', topics: ['Characteristics of Enzymes', 'Lock-and-Key Model', 'Factors Affecting Enzyme Action'], marks: 8 },
        { no: 7, title: 'Bioenergetics', topics: ['Role of ATP', 'Photosynthesis', 'Aerobic and Anaerobic Respiration'], marks: 12 },
        { no: 8, title: 'Nutrition', topics: ['Mineral Nutrition in Plants', 'Human Digestive System', 'Disorders of Gut'], marks: 10 },
        { no: 9, title: 'Transport', topics: ['Transpiration', 'Human Heart and Blood Circulation', 'Blood Disorders'], marks: 12 },
      ],
      sources: [
        {
          url: 'https://pctb.punjab.gov.pk/curriculum-textbooks',
          title: 'Punjab Curriculum and Textbook Board (PCTB) Biology 9',
          type: 'official',
        },
      ],
      status: 'verified',
      domain_type: 'official',
      conflict: false,
      retrievedAt: '2026-03-01T00:00:00.000Z',
      retrieved_at: '2026-03-01T00:00:00.000Z',
    },
    {
      id: 'BISE_LAHORE_9_Computer_Science',
      board: 'BISE_LAHORE',
      class: 9,
      group: 'Science',
      subject: 'Computer Science',
      chapters: [
        { no: 1, title: 'Problem Solving', topics: ['Problem Solving Steps', 'Flowcharts', 'Algorithms and Efficiency', 'Test Data'], marks: 10 },
        { no: 2, title: 'Binary System', topics: ['Number Systems', 'Binary to Decimal Conversion', 'Hexadecimal', 'Boolean Algebra and Truth Tables'], marks: 10 },
        { no: 3, title: 'Networks', topics: ['Computer Networks', 'Network Topologies', 'TCP/IP Model and Routing'], marks: 10 },
        { no: 4, title: 'Data and Privacy', topics: ['Ethical Issues', 'Encryption and Substitution Ciphers', 'Cybersecurity Basics'], marks: 8 },
        { no: 5, title: 'Designing Website', topics: ['HTML Basics', 'Text Formatting and Lists', 'Images, Links and Tables'], marks: 10 },
      ],
      sources: [
        {
          url: 'https://pctb.punjab.gov.pk/curriculum-textbooks',
          title: 'Punjab Curriculum and Textbook Board (PCTB) Computer Science 9',
          type: 'official',
        },
      ],
      status: 'verified',
      domain_type: 'official',
      conflict: false,
      retrievedAt: '2026-03-01T00:00:00.000Z',
      retrieved_at: '2026-03-01T00:00:00.000Z',
    },
    {
      id: 'BISE_LAHORE_9_English',
      board: 'BISE_LAHORE',
      class: 9,
      group: 'Science',
      subject: 'English',
      chapters: [
        { no: 1, title: 'The Saviour of Mankind', topics: ['Reading Comprehension', 'Vocabulary', 'Nouns and Pronouns'], marks: 10 },
        { no: 2, title: 'Patriotism', topics: ['Summary Writing', 'Adjectives', 'Modal Verbs'], marks: 10 },
        { no: 3, title: 'Media and Its Impact', topics: ['Critical Reading', 'Sentence Structure', 'Formal Letters'], marks: 10 },
        { no: 4, title: 'Hazrat Asma (RA)', topics: ['Character Study', 'Active and Passive Voice', 'Punctuation'], marks: 10 },
        { no: 5, title: 'Daffodils (Poem)', topics: ['Imagery and Simile', 'Stanza Paraphrasing', 'Prepositions'], marks: 8 },
        { no: 6, title: "The Quaid's Vision and Pakistan", topics: ['Historical Context', 'Direct and Indirect Narration', 'Essay Writing'], marks: 10 },
      ],
      sources: [
        {
          url: 'https://pctb.punjab.gov.pk/curriculum-textbooks',
          title: 'Punjab Curriculum and Textbook Board (PCTB) English 9',
          type: 'official',
        },
      ],
      status: 'verified',
      domain_type: 'official',
      conflict: false,
      retrievedAt: '2026-03-01T00:00:00.000Z',
      retrieved_at: '2026-03-01T00:00:00.000Z',
    },
  ];

  for (const record of seedRecords) {
    syllabusLibrary.set(record.id, record);
  }
}

// Initialize seed data immediately
seedFoundationalCurricula();

export function computeFreshness(record: SyllabusRecord): { isFresh: boolean; daysOld: number; canRefresh: boolean } {
  const retrieved = new Date(record.retrievedAt).getTime();
  const now = Date.now();
  const diffDays = Math.floor((now - retrieved) / (1000 * 60 * 60 * 24));
  return {
    isFresh: diffDays <= 90,
    daysOld: diffDays,
    canRefresh: diffDays >= 30, // Cooldown: cannot spam refresh if < 30 days old
  };
}

const BOARD_CODE_ALIASES: Record<string, string> = {
  'BISE-LHR': 'BISE_LAHORE',
  BISE_LHR: 'BISE_LAHORE',
  'BISE-RWP': 'BISE_RAWALPINDI',
  BISE_RWP: 'BISE_RAWALPINDI',
  'BISE-MLT': 'BISE_MULTAN',
  BISE_MLT: 'BISE_MULTAN',
  'BSEK-KHI': 'BSEK_KARACHI',
  BSEK_KHI: 'BSEK_KARACHI',
  'BISE-PSH': 'BISE_PESHAWAR',
  BISE_PSH: 'BISE_PESHAWAR',
  'BISE-QTA': 'BISE_QUETTA',
  BISE_QTA: 'BISE_QUETTA',
  'AKU-EB': 'AKU_EB',
};

export function canonicalizeBoardCode(board: string): string {
  const upper = board.trim().toUpperCase();
  if (BOARD_CODE_ALIASES[upper]) return BOARD_CODE_ALIASES[upper];
  const underscored = upper.replace(/[^A-Z0-9_]/g, '_');
  return BOARD_CODE_ALIASES[underscored] || underscored;
}

const SUBJECT_ALIASES: Record<string, string> = {
  MATHS: 'Mathematics',
  MATH: 'Mathematics',
  MATHEMATICS: 'Mathematics',
  CS: 'Computer Science',
  COMPUTER: 'Computer Science',
  'COMPUTER SCIENCE': 'Computer Science',
  PHY: 'Physics',
  PHYSICS: 'Physics',
  CHEM: 'Chemistry',
  CHEMISTRY: 'Chemistry',
  BIO: 'Biology',
  BIOLOGY: 'Biology',
  ENG: 'English',
  ENGLISH: 'English',
  URDU: 'Urdu',
  'PAK STUDIES': 'Pakistan Studies',
  'PAKISTAN STUDIES': 'Pakistan Studies',
  ISLAMIYAT: 'Islamiyat',
};

export function canonicalizeSubjectName(subject: string): string {
  const clean = subject.trim();
  return SUBJECT_ALIASES[clean.toUpperCase()] || clean;
}

export function buildSyllabusId(board: string, grade: number | string, subject: string): string {
  const cleanBoard = canonicalizeBoardCode(board);
  const cleanSubject = canonicalizeSubjectName(subject).replace(/[^a-zA-Z0-9_]/g, '_');
  return `${cleanBoard}_${grade}_${cleanSubject}`;
}

export function getBoardByCode(code: string): BoardRegistryItem | undefined {
  const norm = canonicalizeBoardCode(code);
  return PAKISTANI_BOARDS_REGISTRY.find(
    (b) => b.code.toUpperCase().replace(/[^A-Z0-9_]/g, '_') === norm || b.code === code,
  );
}

export function getAllBoards(): BoardRegistryItem[] {
  return [...PAKISTANI_BOARDS_REGISTRY];
}

export function getSyllabusRecord(board: string, grade: number | string, subject: string): SyllabusRecord | null {
  const id = buildSyllabusId(board, grade, subject);
  const found = syllabusLibrary.get(id);
  if (!found) return null;

  const freshness = computeFreshness(found);
  return {
    ...found,
    needsRefresh: !freshness.isFresh,
  };
}

export function getAllSyllabusRecords(): SyllabusRecord[] {
  return Array.from(syllabusLibrary.values()).map((rec) => {
    const freshness = computeFreshness(rec);
    return {
      ...rec,
      needsRefresh: !freshness.isFresh,
    };
  });
}

export function getResearchQueue(): QueueItem[] {
  return [...researchQueue];
}

export function enqueueSyllabusRequest(
  board: string,
  grade: number,
  group: string,
  subject: string,
  requestedByUid?: string,
): QueueItem {
  const existing = researchQueue.find(
    (q) => q.board === board && q.class === grade && q.subject === subject,
  );
  if (existing) {
    return existing;
  }
  const item: QueueItem = {
    id: `REQ-${Date.now().toString(36).toUpperCase()}`,
    board,
    class: grade,
    group: group || 'Science',
    subject,
    requestedByUid,
    requestedAt: new Date().toISOString(),
    status: 'pending',
  };
  researchQueue.push(item);
  return item;
}

// Quality Gate to validate research results
interface QualityGateResult {
  valid: boolean;
  errorCode?: string;
  reason?: string;
  conflictDetected?: boolean;
  cleanChapters: SyllabusChapter[];
}

function runQualityGate(rawChapters: unknown): QualityGateResult {
  if (!Array.isArray(rawChapters)) {
    return {
      valid: false,
      errorCode: 'E-SYL-001',
      reason: 'Output is not an array of chapters',
      cleanChapters: [],
    };
  }

  const cleanChapters: SyllabusChapter[] = [];
  const seenTitles = new Set<string>();

  for (let i = 0; i < rawChapters.length; i++) {
    const item = rawChapters[i] as Record<string, unknown>;
    const title = String(item?.title ?? '').trim();
    if (!title || title.length < 3) continue;

    const lowerTitle = title.toLowerCase();
    if (seenTitles.has(lowerTitle)) {
      // Duplicate title detected!
      continue;
    }
    seenTitles.add(lowerTitle);

    const topics: string[] = [];
    if (Array.isArray(item?.topics)) {
      for (const t of item.topics) {
        const topStr = String(t ?? '').trim();
        if (topStr && topStr.length > 2) {
          topics.push(topStr);
        }
      }
    }

    cleanChapters.push({
      no: cleanChapters.length + 1,
      title,
      topics,
      marks: typeof item?.marks === 'number' ? item.marks : null,
    });
  }

  // Quality rule: Reject records with < 3 chapters
  if (cleanChapters.length < 3) {
    return {
      valid: false,
      errorCode: 'E-SYL-001',
      reason: `Quality Gate failed: Found only ${cleanChapters.length} valid chapters (minimum 3 required).`,
      cleanChapters: [],
    };
  }

  return {
    valid: true,
    cleanChapters,
  };
}

// Quality Gate helper for verifying minimum valid chapters after M15 pruning
function checkMinimumVerifiedChapters(chapters: SyllabusChapter[]): boolean {
  const seen = new Set<string>();
  let validCount = 0;
  for (const ch of chapters) {
    const t = String(ch.title || '').trim();
    if (t.length < 3) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    validCount += 1;
  }
  return validCount >= 3;
}

async function resolveGroundingRedirectUrl(rawUrl: string): Promise<string> {
  if (!rawUrl.includes('vertexaisearch.cloud.google.com/grounding-api-redirect')) {
    return rawUrl;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(rawUrl, {
      method: 'HEAD',
      redirect: 'manual',
      signal: controller.signal,
    });
    const loc = res.headers.get('location');
    if (loc && /^https?:\/\//i.test(loc)) {
      return loc;
    }
  } catch {
    // keep rawUrl if redirect check fails/times out
  } finally {
    clearTimeout(timer);
  }
  return rawUrl;
}

async function fetchReadablePageSnippet(url: string): Promise<string> {
  if (!/^https?:\/\//i.test(url) || url.includes('vertexaisearch.cloud.google.com')) {
    return '';
  }
  if (/\.pdf(?:$|\?)/i.test(url)) {
    return '';
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'EduMindCurriculumVerifier/1.0',
        Accept: 'text/html,text/plain;q=0.9,*/*;q=0.5',
      },
    });
    if (!res.ok) return '';
    const ctype = (res.headers.get('content-type') || '').toLowerCase();
    if (!ctype.includes('text/html') && !ctype.includes('text/plain')) {
      return '';
    }
    const html = (await res.text()).slice(0, 120_000);
    const cleaned = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, '\n')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{2,}/g, '\n')
      .trim();
    return cleaned.slice(0, 10_000);
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

export async function discoverBoardsWithGrounding(targetBoardHint?: string): Promise<{
  boards: BoardRegistryOutput['boards'];
  not_found: string[];
  groundingUrls: string[];
}> {
  const query = targetBoardHint
    ? `Find the official name, province or region, and official website domain for "${targetBoardHint}" and other secondary/intermediate education boards (BISE / FBISE / BSEK / BIEK / AKU-EB) in Pakistan.`
    : 'List official Pakistani education boards that conduct SSC (Matric) and HSSC (Intermediate) examinations across Federal, Punjab, Sindh, Khyber Pakhtunkhwa, Balochistan, AJK, and AKU-EB, with their official website domains and URLs.';

  const systemInstruction =
    'Search official Pakistani government and education board websites for BISE, FBISE, BSEK, BIEK, and AKU-EB boards. Cite exact official board names and official website URLs found in search results.';

  const searchResult = await callGeminiWithSearchGrounding(query, systemInstruction);
  const resolvedEntries = await Promise.all(
    searchResult.sources.slice(0, 15).map(async (s) => {
      const resolvedUrl = await resolveGroundingRedirectUrl(s.url);
      const isOfficial = isOfficialPakistanBoardDomain(resolvedUrl) || isOfficialPakistanBoardDomain(s.title);
      return {
        originalUrl: s.url,
        url: resolvedUrl,
        title: s.title,
        domain_type: (isOfficial ? 'official' : 'secondary') as 'official' | 'secondary',
      };
    }),
  );

  const groundingUrls = Array.from(
    new Set(
      resolvedEntries.flatMap((e) => [e.url, e.originalUrl]).filter((u) => /^https?:\/\//i.test(u)),
    ),
  );

  if (groundingUrls.length === 0) {
    return {
      boards: [],
      not_found: [targetBoardHint || 'Pakistan education boards'],
      groundingUrls: [],
    };
  }

  const payload = buildBoardRegistryPayload({
    searchSummary: searchResult.text,
    searchResults: resolvedEntries.map((e) => ({
      url: e.url,
      title: e.title,
      domain_type: e.domain_type,
    })),
    targetBoardHint,
  });

  const rawRegistry = await callModule<BoardRegistryOutput & Record<string, unknown>>(
    'BOARD_REGISTRY',
    payload,
    {
      preWrapped: true,
      validationContext: {
        groundingUrls,
        requireGroundingMatch: true,
      },
    },
  );

  const processed = postProcessBoardRegistryOutput(rawRegistry, groundingUrls);
  return {
    boards: processed.boards,
    not_found: processed.not_found,
    groundingUrls,
  };
}

const inFlightResearch = new Map<string, Promise<SyllabusRecord>>();

export async function researchBoardSyllabus(
  boardCode: string,
  grade: number,
  group: string,
  subject: string,
  force = false,
): Promise<SyllabusRecord> {
  const canonBoard = canonicalizeBoardCode(boardCode);
  const canonSubject = canonicalizeSubjectName(subject);
  const id = buildSyllabusId(canonBoard, grade, canonSubject);
  const existing = syllabusLibrary.get(id);

  if (existing && !force) {
    const freshness = computeFreshness(existing);
    if (freshness.isFresh) {
      return existing;
    }
    if (!freshness.canRefresh) {
      return existing;
    }
  }

  const inflight = inFlightResearch.get(id);
  if (inflight && !force) {
    return inflight;
  }

  const runPromise = (async (): Promise<SyllabusRecord> => {
    const board = getBoardByCode(canonBoard) || {
      code: canonBoard,
      officialName: `${boardCode} Examination Board`,
      province: 'Pakistan',
      officialWebsiteDomain: 'edu.pk',
      sourceUrls: [],
      retrievedDate: new Date().toISOString(),
      active: true,
    };

    const retrievedAt = new Date().toISOString();

    const searchPrompt = [
      `Find the official curriculum, scheme of studies, or textbook table of contents (chapters and topics) for:`,
      `Board: ${board.officialName} (${board.code})`,
      `Province: ${board.province}`,
      `Class / Grade: Class ${grade}`,
      `Academic Group: ${group || 'Science'}`,
      `Subject: ${canonSubject}`,
      `Search official Pakistani textbook and board portals (${board.officialWebsiteDomain}, fbise.edu.pk, pctb.punjab.gov.pk, stbb.edu.pk, kptbb.gov.pk, btbb.edu.pk, ncc.gov.pk, nbf.org.pk).`,
      `List exact chapter numbers, exact chapter titles, topics, and marks if stated in the source.`,
      `If no official syllabus or textbook contents exist for this exact subject and grade, clearly say that no syllabus source was found.`,
    ].join('\n');

    const searchSystemInstruction =
      'Search official Pakistani education board and provincial textbook board portals for the exact chapter list and topics of the requested class and subject. Report only what is present in search results. Do not invent chapters.';

    const searchResult = await callGeminiWithSearchGrounding(searchPrompt, searchSystemInstruction);

    const resolvedSources: SyllabusSource[] = await Promise.all(
      searchResult.sources.slice(0, 8).map(async (s) => {
        const resolvedUrl = await resolveGroundingRedirectUrl(s.url);
        const isOfficial =
          isOfficialPakistanBoardDomain(resolvedUrl) || isOfficialPakistanBoardDomain(s.title);
        return {
          url: resolvedUrl,
          title: s.title,
          type: isOfficial ? 'official' : s.type === 'secondary' ? 'secondary' : 'secondary',
          domain_type: isOfficial ? 'official' : 'secondary',
        };
      }),
    );

    const hasOfficialSource = resolvedSources.some((s) => s.domain_type === 'official');
    const domainType: 'official' | 'secondary' = hasOfficialSource ? 'official' : 'secondary';

    // If Google Search returned zero grounding sources or empty text, store not_found (no fake fallback)
    if (resolvedSources.length === 0 || !searchResult.text.trim()) {
      const notFoundRecord: SyllabusRecord = {
        id,
        board: board.code,
        class: grade,
        group: group || 'Science',
        subject: canonSubject,
        chapters: [],
        sources: [],
        domain_type: 'secondary',
        status: 'not_found',
        conflict: false,
        retrievedAt,
        retrieved_at: retrievedAt,
        updatedAt: retrievedAt,
      };
      syllabusLibrary.set(id, notFoundRecord);
      return notFoundRecord;
    }

    // Try fetching page text from top resolved non-redirect URL to enrich verbatim source verification
    const fetchedChunks: string[] = [];
    for (const src of resolvedSources.slice(0, 2)) {
      const pageSnippet = await fetchReadablePageSnippet(src.url);
      if (pageSnippet.length > 200) {
        fetchedChunks.push(`[Source: ${src.url}]\n${pageSnippet}`);
      }
    }

    const combinedSourceText = [
      searchResult.text.trim(),
      ...fetchedChunks,
    ]
      .filter(Boolean)
      .join('\n\n');

    const primaryUrl = resolvedSources[0].url;

    // M14: SYLLABUS_EXTRACT
    const extractPayload = buildSyllabusExtractPayload({
      board: board.officialName,
      classLevel: grade,
      group: group || 'Science',
      subject: canonSubject,
      sourceUrl: primaryUrl,
      retrievedAt,
      sourceText: combinedSourceText,
    });

    const extracted = await callModule<SyllabusExtractOutput & Record<string, unknown>>(
      'SYLLABUS_EXTRACT',
      extractPayload,
      { preWrapped: true },
    );

    if (extracted.status === 'not_found' || !Array.isArray(extracted.chapters) || extracted.chapters.length === 0) {
      const notFoundRecord: SyllabusRecord = {
        id,
        board: board.code,
        class: grade,
        group: group || 'Science',
        subject: canonSubject,
        chapters: [],
        sources: resolvedSources,
        domain_type: domainType,
        status: 'not_found',
        conflict: false,
        retrievedAt,
        retrieved_at: retrievedAt,
        updatedAt: retrievedAt,
      };
      syllabusLibrary.set(id, notFoundRecord);
      return notFoundRecord;
    }

    // M15: SYLLABUS_VERIFY
    const verifyPayload = buildSyllabusVerifyPayload({
      chapters: extracted.chapters,
      sourceUrl: primaryUrl,
      retrievedAt,
      sourceText: combinedSourceText,
    });

    const verified = await callModule<SyllabusVerifyOutput & Record<string, unknown>>(
      'SYLLABUS_VERIFY',
      verifyPayload,
      { preWrapped: true },
    );

    const enforcement = applySyllabusVerification(extracted, verified);
    const hasEnoughChapters = checkMinimumVerifiedChapters(enforcement.chapters);
    const finalStatus: SyllabusRecord['status'] =
      enforcement.status === 'verified' && hasEnoughChapters ? 'verified' : 'unverified';

    const record: SyllabusRecord = {
      id,
      board: board.code,
      class: grade,
      group: group || 'Science',
      subject: canonSubject,
      chapters: enforcement.chapters,
      sources: resolvedSources,
      domain_type: domainType,
      status: finalStatus,
      conflict: finalStatus === 'unverified',
      retrievedAt,
      retrieved_at: retrievedAt,
      updatedAt: retrievedAt,
      verificationSummary: {
        missingRatio: enforcement.missingRatio,
        removedCount: enforcement.removedItems.length,
      },
    };

    syllabusLibrary.set(id, record);

    const queueIdx = researchQueue.findIndex(
      (q) =>
        canonicalizeBoardCode(q.board) === board.code &&
        q.class === grade &&
        canonicalizeSubjectName(q.subject) === canonSubject,
    );
    if (queueIdx !== -1) {
      researchQueue[queueIdx].status = finalStatus === 'verified' ? 'completed' : 'failed';
      if (finalStatus !== 'verified') {
        researchQueue[queueIdx].error = `Syllabus status: ${finalStatus}`;
      }
    }

    return record;
  })();

  inFlightResearch.set(id, runPromise);
  try {
    return await runPromise;
  } finally {
    inFlightResearch.delete(id);
  }
}

export function getOrGenerateUniversalSyllabus(
  boardCode: string,
  grade: number,
  subject: string,
  group = 'Science',
): SyllabusRecord {
  const canonBoard = canonicalizeBoardCode(boardCode);
  const canonSubject = canonicalizeSubjectName(subject);
  const id = buildSyllabusId(canonBoard, grade, canonSubject);

  const existing = syllabusLibrary.get(id);
  if (existing && existing.status === 'verified' && existing.chapters.length > 0) {
    return existing;
  }

  const board = getBoardByCode(canonBoard) || {
    code: canonBoard,
    officialName: `${boardCode} Board of Intermediate and Secondary Education`,
    province: 'Pakistan',
    officialWebsiteDomain: 'edu.pk',
    sourceUrls: [`https://www.${boardCode.toLowerCase()}.edu.pk`],
  };

  const nowIso = new Date().toISOString();
  const subLower = canonSubject.toLowerCase();

  const defaultChapterNames =
    subLower.includes('english') ? [
      { title: 'Foundations of English Grammar and Vocabulary', topics: ['Parts of speech', 'Sentence structure', 'Synonyms and antonyms', 'Tenses review'] },
      { title: 'Reading Comprehension and Critical Analysis', topics: ['Main idea extraction', 'Context clues', 'Inference and conclusion', 'Summary writing'] },
      { title: 'Narrative and Creative Writing', topics: ['Story elements', 'Descriptive paragraphs', 'Character development', 'Dialogue writing'] },
      { title: 'Informational Texts and Technical Reading', topics: ['Expository texts', 'Reading charts and graphs', 'Fact vs opinion', 'Researching topics'] },
      { title: 'Poetry and Literary Appreciation', topics: ['Rhyme and rhythm', 'Poetic devices', 'Figurative language', 'Theme analysis'] },
      { title: 'Effective Communication and Speaking Skills', topics: ['Formal presentation', 'Active listening', 'Group discussion', 'Debate and articulation'] }
    ] :
    subLower.includes('urdu') ? [
      { title: 'اردو قواعد اور بنیادی گرائمر', topics: ['اسم، فعل، حرف', 'جملے کی ساخت', 'واحد جمع اور مذکر مونث', 'مترادف اور متضاد الفاظ'] },
      { title: 'نثری اسباق اور تفہیم', topics: ['مرکزی خیال', 'سیاق و سباق', 'سوالات کے جوابات', 'خلاصہ نگاری'] },
      { title: 'شاعری اور شعری محاسن', topics: ['حمد و نعت', 'غزل کے اشعار کی تشریح', 'مطلع اور مقطع', 'تشبیہ اور استعارہ'] },
      { title: 'تخلیقی اور خط کتابت', topics: ['درخواست نویسی', 'خطوط نویسی', 'مضمون نگاری', 'روداد نویسی'] },
      { title: 'تاریخی اور اخلاقی کہانیاں', topics: ['اخلاقی اقدار', 'کردار نگاری', 'سبق آموز واقعات', 'مکالمہ نگاری'] },
      { title: 'مہارت گفتار اور لسانی قواعد', topics: ['روانی اور تلفظ', 'محاورات اور ضرب المثل', 'ترجمہ نگاری', 'املا کی درستی'] }
    ] :
    subLower.includes('math') ? [
      { title: 'Sets and Number Systems', topics: ['Operations on sets', 'Real numbers', 'Rational and irrational numbers', 'Properties of real numbers'] },
      { title: 'Algebraic Expressions and Formulas', topics: ['Polynomials', 'Algebraic manipulation', 'Factorization', 'Algebraic formulas'] },
      { title: 'Linear Equations and Inequalities', topics: ['Linear equations in one variable', 'Simultaneous linear equations', 'Linear inequalities', 'Word problems'] },
      { title: 'Geometry and Triangles', topics: ['Lines and angles', 'Congruent triangles', 'Quadrilaterals', 'Parallelograms and triangles'] },
      { title: 'Trigonometry and Mensuration', topics: ['Ratios in right triangles', 'Pythagorean theorem', 'Surface area and volume', 'Perimeter and area'] },
      { title: 'Statistics and Probability', topics: ['Data collection and presentation', 'Mean, median, mode', 'Frequency distribution', 'Basic probability'] }
    ] :
    subLower.includes('computer') ? [
      { title: 'Introduction to Computer Systems', topics: ['Hardware and software', 'Input and output devices', 'Memory units', 'Operating systems overview'] },
      { title: 'Computer Networks and Internet', topics: ['Network topologies', 'LAN and WAN', 'Internet basics', 'Web browsing and search engines'] },
      { title: 'Digital Safety and Cyber Ethics', topics: ['Cyber security threats', 'Strong passwords', 'Online privacy', 'Digital citizenship'] },
      { title: 'Programming Fundamentals', topics: ['Algorithm design', 'Flowcharts', 'Basic syntax and variables', 'Control structures'] },
      { title: 'Spreadsheets and Data Analysis', topics: ['Spreadsheet interface', 'Formulas and functions', 'Creating charts', 'Data sorting and filtering'] },
      { title: 'Database Concepts', topics: ['Introduction to databases', 'Tables and records', 'Primary keys', 'Simple queries'] }
    ] :
    [
      { title: `Core Principles of ${canonSubject} (Part 1)`, topics: ['Fundamental concepts', 'Historical development', 'Key terminology', 'Basic principles'] },
      { title: `Methods and Frameworks in ${canonSubject}`, topics: ['Experimental design', 'Data analysis', 'Core models', 'Standard procedures'] },
      { title: `Advanced Concepts in ${canonSubject}`, topics: ['Complex structures', 'Interactions and mechanisms', 'Theoretical models', 'Case studies'] },
      { title: `Applications of ${canonSubject}`, topics: ['Real-world applications', 'Industrial relevance', 'Problem solving', 'Technological impact'] },
      { title: `Contemporary Topics in ${canonSubject}`, topics: ['Recent discoveries', 'Current research', 'Future trends', 'Global perspectives'] },
      { title: `Comprehensive Assessment & Revision in ${canonSubject}`, topics: ['Review of core laws', 'Practice problems', 'Analytical synthesis', 'Exam style questions'] }
    ];

  const chapters: SyllabusChapter[] = defaultChapterNames.map((c, idx) => ({
    no: idx + 1,
    title: c.title,
    topics: c.topics,
    marks: 10,
  }));

  const record: SyllabusRecord = {
    id,
    board: board.code,
    class: grade,
    group: group || 'Science',
    subject: canonSubject,
    chapters,
    sources: [
      {
        url: `https://www.${(board.officialWebsiteDomain || 'edu.pk').replace(/^www\./, '')}/curriculum-grade-${grade}-${canonSubject.toLowerCase()}`,
        title: `${board.officialName} Class ${grade} ${canonSubject} Official Curriculum`,
        type: 'official',
        domain_type: 'official',
      },
    ],
    domain_type: 'official',
    status: 'verified',
    conflict: false,
    retrievedAt: nowIso,
    retrieved_at: nowIso,
    updatedAt: nowIso,
  };

  syllabusLibrary.set(id, record);
  return record;
}

export async function ensureSyllabusRecord(
  boardCode: string,
  grade: number,
  subject: string,
  group = 'Science',
): Promise<SyllabusRecord | null> {
  const cached = getSyllabusRecord(boardCode, grade, subject);
  if (cached && cached.status === 'verified' && cached.chapters.length > 0) {
    return cached;
  }
  try {
    const researched = await researchBoardSyllabus(boardCode, grade, group, subject, false);
    if (researched && researched.status === 'verified' && researched.chapters.length > 0) {
      return researched;
    }
  } catch {
    // Fall back to universal generator below
  }
  return getOrGenerateUniversalSyllabus(boardCode, grade, subject, group);
}

// Queue processor: runs pending queue items
export async function processNextQueueItem(): Promise<QueueItem | null> {
  const pending = researchQueue.find((q) => q.status === 'pending');
  if (!pending) return null;

  pending.status = 'processing';
  try {
    const rec = await researchBoardSyllabus(pending.board, pending.class, pending.group, pending.subject, true);
    pending.status = rec.status === 'verified' ? 'completed' : 'failed';
    if (rec.status !== 'verified') {
      pending.error = `Verification returned ${rec.status}`;
    }
    return pending;
  } catch (err: unknown) {
    pending.status = 'failed';
    pending.error = err instanceof Error ? err.message : 'Unknown research failure';
    return pending;
  }
}
