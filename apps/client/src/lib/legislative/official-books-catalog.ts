import type { ChamberBookCode } from "@gabinete360/types";

export interface OfficialBookCatalogItem {
  book_code: ChamberBookCode;
  book_number: number;
  title: string;
  legal_basis: string;
  description: string;
}

export const OFFICIAL_BOOK_CATALOG: OfficialBookCatalogItem[] = [
  {
    book_code: "book_1_atas_plenario",
    book_number: 1,
    title: "Livro 1 — Atas das Sessões do Plenário",
    legal_basis: "RI Art. 41 e Art. 260 § 1º, I",
    description:
      "Lavratura cronológica das reuniões ordinárias, extraordinárias, solenes, preparatórias e secretas (com disponibilização 48h antes).",
  },
  {
    book_code: "book_2_atas_comissoes",
    book_number: 2,
    title: "Livro 2 — Atas das Reuniões das Comissões",
    legal_basis: "RI Art. 101 e Art. 260 § 1º, II",
    description:
      "Registros das deliberações das 4 Comissões Permanentes, Comissões Especiais e CPIs.",
  },
  {
    book_code: "book_3_leis_decretos_resolucoes",
    book_number: 3,
    title: "Livro 3 — Registro de Leis, Decretos Legislativos e Resoluções",
    legal_basis: "LOM Art. 45 / RI Art. 260 § 1º, III",
    description: "Numeração oficial e texto consolidado de normas aprovadas pela Casa.",
  },
  {
    book_code: "book_4_autografos_sancao",
    book_number: 4,
    title: "Livro 4 — Projetos Aprovados para Sanção (Autógrafos)",
    legal_basis: "RI Art. 237 e LOM Art. 52",
    description:
      "Consolidação das redações finais aprovadas remetidas ao Prefeito para sanção ou veto em até 15 dias úteis.",
  },
  {
    book_code: "book_5_leis_promulgadas",
    book_number: 5,
    title: "Livro 5 — Registro de Leis Promulgadas e Sancionadas",
    legal_basis: "LOM Arts. 46 § 2º e 52 § 7º / RI Art. 260",
    description:
      "Leis sancionadas pelo Executivo e leis/emendas promulgadas diretamente pelo Presidente da Câmara.",
  },
  {
    book_code: "book_6_atos_mesa_presidencia",
    book_number: 6,
    title: "Livro 6 — Atos da Mesa e da Presidência (Portarias e Ordens)",
    legal_basis: "LOM Arts. 88–95 / RI Art. 257 e Art. 260",
    description:
      "Portarias administrativas, designações, férias/diárias e Ordens de Serviço da Secretaria Legislativa.",
  },
  {
    book_code: "book_7_termos_posse",
    book_number: 7,
    title: "Livro 7 — Termos de Posse & Declarações de Bens",
    legal_basis: "LOM Art. 182 / RI Art. 5º e Art. 260",
    description:
      "Termos de posse de Vereadores, Prefeito, Vice-Prefeito e servidores com declaração pública de bens.",
  },
  {
    book_code: "book_8_contratos",
    book_number: 8,
    title: "Livro 8 — Termos de Contrato, Convênio e Aditivos",
    legal_basis: "LOM Art. 109 / RI Art. 260",
    description:
      "Contratos administrativos, permissões, concessões e termos firmados pela Câmara Municipal.",
  },
  {
    book_code: "book_9_precedentes_regimentais",
    book_number: 9,
    title: "Livro 9 — Registro de Precedentes Regimentais",
    legal_basis: "RI Art. 152 e Art. 260 § 1º, IX",
    description:
      "Jurisprudência interna da Casa firmada em Questões de Ordem e decisões soberanas do Plenário.",
  },
];
