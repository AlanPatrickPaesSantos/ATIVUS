import '@testing-library/jest-dom/vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, NetworkError } from '../../../shared/api/errors'
import { AcMaterialsPage } from './AcMaterialsPage'

const apiState = vi.hoisted(() => ({ create: vi.fn(), createCatalog: vi.fn() }))

vi.mock('../api/acApi', () => ({
  createAcMaterial: apiState.create,
  createAcMaterialCatalogItem: apiState.createCatalog,
}))

vi.mock('../api/acQueries', () => ({
  useAcMaterialsQuery: () => ({ data: { items: [{ id: '1', patrimony: 'AC-1', type: 'Rádio', model: 'X', brand: 'Y', situation: 'active', location: 'AC', unit: null, custody: { scope: 'AC', unit: null }, category: 'Comunicação', history: [] }], total: 1 }, isLoading: false, isError: false }),
  useAcMaterialOptionsQuery: () => ({ data: { types: [{ id: 'type-1', kind: 'type', name: 'Rádio' }], brands: [{ id: 'brand-1', kind: 'brand', name: 'Motorola' }], models: [{ id: 'model-1', kind: 'model', name: 'APX', brandId: 'brand-1' }], locations: ['Almoxarifado Central (AC)', 'Transferências'] }, isLoading: false, isError: false, refetch: vi.fn() }),
  useAcMaterialQuery: () => ({ isLoading: false, isError: false }),
  useInvalidateAcQueries: () => vi.fn(),
}))

const session = { userId: 'ac', name: 'AC', registration: '1', role: 'ac_operator' as const, unit: null }
const renderPage = (role: 'ac_operator' | 'ditel_admin') => render(<QueryClientProvider client={new QueryClient()}><AcMaterialsPage session={{ ...session, role }} /></QueryClientProvider>)

async function fillAndSubmitMaterial(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
  await user.type(within(dialog).getByLabelText(/RP patrimonial/), 'RP-ERROR')
  await user.selectOptions(within(dialog).getByLabelText(/Tipo de equipamento/), 'Rádio')
  await user.selectOptions(within(dialog).getByLabelText(/^Modelo/), 'APX')
  await user.selectOptions(within(dialog).getByLabelText(/^Marca/), 'Motorola')
  await user.selectOptions(within(dialog).getByLabelText(/Localização/), 'Almoxarifado Central (AC)')
  await user.click(within(dialog).getByRole('button', { name: 'Cadastrar material' }))
}

afterEach(() => {
  apiState.create.mockReset()
  apiState.createCatalog.mockReset()
})

describe('AcMaterialsPage', () => {
  it('lista materiais e mostra cadastro somente ao operador AC', () => {
    renderPage('ac_operator')
    expect(screen.getByRole('region', { name: 'Materiais da AC' })).toHaveClass('ac-materials-page')
    expect(screen.getByRole('searchbox', { name: 'Pesquisar RP, N/S ou descrição' })).toHaveClass('ac-control')
    expect(screen.getByRole('navigation', { name: 'Paginação dos materiais AC' })).toHaveClass('ac-pagination')
    expect(screen.getByRole('heading', { name: 'Materiais da AC' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /cadastrar material/i })).toBeInTheDocument()
    expect(screen.getByText('AC-1')).toBeInTheDocument()
  })
  it('mantém a consulta para DITEL, sem exibir ação de cadastro', () => {
    renderPage('ditel_admin')
    expect(screen.queryByRole('button', { name: /cadastrar material/i })).not.toBeInTheDocument()
  })

  it('apresenta o cadastro AC em seções com campos em português e ações claras', async () => {
    const user = userEvent.setup()
    apiState.create.mockResolvedValueOnce({ id: 'created' })
    renderPage('ac_operator')

    await user.click(screen.getByRole('button', { name: /cadastrar material/i }))

    const dialog = screen.getByRole('dialog', { name: 'Cadastrar material AC' })
    expect(within(dialog).getByRole('group', { name: 'Identificação' })).toBeInTheDocument()
    expect(within(dialog).getByRole('group', { name: 'Patrimônio e situação' })).toBeInTheDocument()
    expect(within(dialog).getByLabelText(/RP patrimonial/)).toBeRequired()
    expect(within(dialog).getByLabelText(/Tipo de equipamento/)).toBeRequired()
    expect(within(dialog).getByLabelText(/^Modelo/)).toBeRequired()
    expect(within(dialog).getByLabelText(/^Marca/)).toBeRequired()
    expect(within(dialog).getByLabelText(/^Categoria/)).not.toBeRequired()
    expect(within(dialog).getByLabelText(/^Número de série/)).not.toBeRequired()
    expect(within(dialog).getByLabelText(/Localização/)).toBeRequired()
    expect(within(dialog).getByLabelText(/Situação/)).toBeRequired()
    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Cadastrar material' })).toBeInTheDocument()
    expect(within(dialog).getByText('O material será criado sem associação a uma unidade operacional.')).toBeInTheDocument()
  })

  it('fecha o cadastro pelo botão Cancelar sem enviar dados', async () => {
    const user = userEvent.setup()
    renderPage('ac_operator')

    await user.click(screen.getByRole('button', { name: /cadastrar material/i }))
    await user.click(screen.getByRole('button', { name: 'Cancelar' }))

    expect(screen.queryByRole('dialog', { name: 'Cadastrar material AC' })).not.toBeInTheDocument()
    expect(apiState.create).not.toHaveBeenCalled()
  })

  it('envia os campos preenchidos e bloqueia o botão durante o cadastro', async () => {
    const user = userEvent.setup()
    let resolve!: (value: { id: string }) => void
    apiState.create.mockImplementationOnce(() => new Promise((done) => { resolve = done }))
    renderPage('ac_operator')

    await user.click(screen.getByRole('button', { name: /cadastrar material/i }))
    const dialog = screen.getByRole('dialog', { name: 'Cadastrar material AC' })
    await user.type(within(dialog).getByLabelText(/RP patrimonial/), 'RP-001')
    await user.selectOptions(within(dialog).getByLabelText(/Tipo de equipamento/), 'Rádio')
    await user.selectOptions(within(dialog).getByLabelText(/^Marca/), 'Motorola')
    await user.selectOptions(within(dialog).getByLabelText(/^Modelo/), 'APX')
    await user.type(within(dialog).getByLabelText(/^Categoria/), 'Comunicação')
    await user.type(within(dialog).getByLabelText(/^Número de série/), 'SN-001')
    await user.selectOptions(within(dialog).getByLabelText(/Localização/), 'Almoxarifado Central (AC)')
    await user.selectOptions(within(dialog).getByLabelText(/Situação/), 'maintenance')
    await user.type(within(dialog).getByLabelText(/^Observações/), 'Recebido para distribuição')
    const submit = within(dialog).getByRole('button', { name: 'Cadastrar material' })
    await user.click(submit)

    expect(submit).toBeDisabled()
    expect(apiState.create).toHaveBeenCalledTimes(1)
    expect(apiState.create.mock.calls[0][0]).toEqual(expect.objectContaining({ patrimony: 'RP-001', type: 'Rádio', situation: 'maintenance', location: 'Almoxarifado Central (AC)' }))
    resolve({ id: 'created' })
  })

  it('exibe a mensagem de patrimônio duplicado retornada pelo backend', async () => {
    const user = userEvent.setup()
    apiState.create.mockRejectedValueOnce(new ApiError(409, { code: 'DUPLICATE_PATRIMONY', message: 'Patrimônio já cadastrado.' }))
    renderPage('ac_operator')

    await user.click(screen.getByRole('button', { name: /cadastrar material/i }))
    const dialog = screen.getByRole('dialog', { name: 'Cadastrar material AC' })
    await user.type(within(dialog).getByLabelText(/RP patrimonial/), 'RP-001')
    await user.selectOptions(within(dialog).getByLabelText(/Tipo de equipamento/), 'Rádio')
    await user.selectOptions(within(dialog).getByLabelText(/^Modelo/), 'APX')
    await user.selectOptions(within(dialog).getByLabelText(/^Marca/), 'Motorola')
    await user.selectOptions(within(dialog).getByLabelText(/Localização/), 'Almoxarifado Central (AC)')
    await user.click(within(dialog).getByRole('button', { name: 'Cadastrar material' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('RP já cadastrado.')
    expect(within(dialog).getByRole('button', { name: 'Cadastrar material' })).toBeEnabled()
  })

  it.each([
    [new ApiError(403, { code: 'INVALID_ORIGIN', message: 'Origem da requisição não permitida.' }), 'Origem da requisição não permitida.'],
    [new ApiError(403, { code: 'FORBIDDEN', message: 'Perfil sem acesso.' }), 'Seu perfil não pode cadastrar materiais AC.'],
    [new NetworkError(), 'Falha de rede. Tente novamente.'],
  ] as const)('exibe a mensagem correta para erro de cadastro', async (error, expected) => {
    const user = userEvent.setup()
    apiState.create.mockRejectedValueOnce(error)
    renderPage('ac_operator')

    await user.click(screen.getByRole('button', { name: /cadastrar material/i }))
    const dialog = screen.getByRole('dialog', { name: 'Cadastrar material AC' })
    await fillAndSubmitMaterial(user, dialog)

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(expected)
  })

  it('exibe mensagem específica para conflito do catálogo sem confundir com RP duplicado', async () => {
    const user = userEvent.setup()
    apiState.createCatalog.mockRejectedValueOnce(new ApiError(409, { code: 'AC_CATALOG_CONFLICT', message: 'Já existe uma opção com esse nome para o escopo selecionado.' }))
    renderPage('ac_operator')

    await user.click(screen.getByRole('button', { name: /cadastrar material/i }))
    const dialog = screen.getByRole('dialog', { name: 'Cadastrar material AC' })
    await user.selectOptions(within(dialog).getByLabelText(/^Marca/), '__create__')
    const catalogDialog = screen.getByRole('dialog', { name: 'Cadastrar nova marca' })
    await user.type(within(catalogDialog).getByLabelText('Nome'), 'Motorola')
    await user.click(within(catalogDialog).getByRole('button', { name: 'Cadastrar' }))

    expect(await within(catalogDialog).findByRole('alert')).toHaveTextContent('Já existe uma opção com esse nome.')
    expect(within(catalogDialog).queryByText('RP já cadastrado.')).not.toBeInTheDocument()
  })

  it.each([
    ['type', 'Cadastrar novo tipo de equipamento', /Tipo de equipamento/],
    ['brand', 'Cadastrar nova marca', /^Marca/],
    ['model', 'Cadastrar novo modelo', /^Modelo/],
  ] as const)('usa o título concordado ao cadastrar uma nova opção de catálogo (%s)', async (kind, title, label) => {
    const user = userEvent.setup()
    renderPage('ac_operator')

    await user.click(screen.getByRole('button', { name: /cadastrar material/i }))
    const dialog = screen.getByRole('dialog', { name: 'Cadastrar material AC' })
    await user.selectOptions(within(dialog).getByLabelText(label), '__create__')

    expect(screen.getByRole('dialog', { name: title })).toBeInTheDocument()
  })

  it('opens inline catalog registration and selects the new brand without losing RP', async () => {
    const user = userEvent.setup()
    apiState.createCatalog.mockResolvedValueOnce({ id: 'brand-2', kind: 'brand', name: 'Kenwood' })
    renderPage('ac_operator')
    await user.click(screen.getByRole('button', { name: /cadastrar material/i }))
    const dialog = screen.getByRole('dialog', { name: 'Cadastrar material AC' })
    await user.type(within(dialog).getByLabelText(/RP patrimonial/), 'RP-KEEP')
    await user.selectOptions(within(dialog).getByLabelText(/^Marca/), '__create__')
    const catalogDialog = screen.getByRole('dialog', { name: 'Cadastrar nova marca' })
    await user.type(within(catalogDialog).getByLabelText('Nome'), 'Kenwood')
    await user.click(within(catalogDialog).getByRole('button', { name: 'Cadastrar' }))
    expect(apiState.createCatalog.mock.calls[0][0]).toEqual({ kind: 'brand', name: 'Kenwood' })
    expect(within(dialog).getByLabelText(/RP patrimonial/)).toHaveValue('RP-KEEP')
    await waitFor(() => expect(within(dialog).getByLabelText(/^Marca/)).toHaveValue('Kenwood'))
  })
})
