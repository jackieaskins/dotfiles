---@type LazySpec
return {
  'folke/lazydev.nvim',
  ft = 'lua',
  config = function()
    require('lazydev').setup({
      library = {
        'catppuccin',
        'lazy.nvim',
        'mini.icons',
        'nvim-lspconfig',
        'snacks.nvim',
      },
    })
  end,
}
