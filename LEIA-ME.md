# Cola Aí

## Testar no seu computador (sem cobrar)
Precisa do Node.js 18 ou mais novo.

    npm install
    SIMULAR_PAGAMENTO=1 npm start

No Windows (PowerShell): `$env:SIMULAR_PAGAMENTO="1"; npm start`
Abra http://localhost:3000

## Cobrar de verdade
1. Crie uma conta no Mercado Pago com chave Pix cadastrada.
2. Em mercadopago.com.br/developers, crie uma aplicação e copie o Access Token de produção.
3. Na hospedagem, defina a variável `MP_ACCESS_TOKEN`. Não coloque o token no código.
4. **Não** defina `SIMULAR_PAGAMENTO` no site publicado: ele libera tudo de graça.
5. Faça uma compra real de R$ 2,00 para conferir antes de divulgar.

## Publicar
Precisa de hospedagem que rode Node.js (ex.: Render, Railway, uma VPS). Hospedagem só de HTML não serve.
Use HTTPS e rode apenas uma instância: os pedidos ficam na memória e se perdem se o servidor reiniciar.

## Antes de divulgar
- Publique termos de uso, política de privacidade e um contato para reembolso.
- Proíba áudios e imagens sem autorização de quem tem os direitos.
- Não use o nome ou o logotipo do WhatsApp como se o site fosse oficial.
