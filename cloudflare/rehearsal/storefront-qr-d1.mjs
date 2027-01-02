import qrcode from 'qrcode-generator';
import {storefrontView} from './catalogue-authoring-d1.mjs';
import {need} from './onboarding-d1.mjs';

export function storefrontMatrix(destination) {
    need(
        typeof destination === 'string' &&
        destination.length <= 512,
        'invalid_qr'
    );

    const code = qrcode(0, 'M');
    code.addData(destination, 'Byte');
    code.make();

    const size = code.getModuleCount();

    return Array.from(
        {length: size},
        (_, y) => Array.from(
            {length: size},
            (_, x) => code.isDark(y, x)
        )
    );
}

export function storefrontSVG(destination) {
    const matrix = storefrontMatrix(destination);
    const size = matrix.length + 8;
    const paths = [];

    for (let y = 0; y < matrix.length; y++) {
        for (let x = 0; x < matrix.length; x++) {
            if (matrix[y][x]) {
                paths.push(
                    `M${x+4} ${y+4}h1v1h-1z`
                );
            }
        }
    }

    return (
        '<svg xmlns="http://www.w3.org/2000/svg" ' +
        `viewBox="0 0 ${size} ${size}" ` +
        'width="512" height="512" ' +
        'shape-rendering="crispEdges">' +
        `<rect width="${size}" height="${size}" fill="#fff"/>` +
        `<path fill="#000" d="${paths.join('')}"/>` +
        '</svg>'
    );
}

export function validatedBase(origin, environment) {
    const base = new URL(origin);

    need(
        !base.username &&
        !base.password &&
        (
            (
                environment === 'test' &&
                ['localhost','127.0.0.1','[::1]']
                    .includes(base.hostname) &&
                ['http:','https:'].includes(base.protocol)
            ) ||
            (
                environment === 'restricted-staging' &&
                base.origin ===
                    'https://commerce-staging.tentaship.com'
            ) ||
            (
                (environment === 'restricted-production' || environment === 'public-production') &&
                base.origin === 'https://tentaship.uk'
            )
        ),
        'invalid_origin'
    );
    return base;
}

export async function downloadStorefrontQR(
    db, token, business, origin, environment
) {
    const store = await storefrontView(
        db, token, business
    );

    need(store.configured && store.public,
         'not_found');

    const base = validatedBase(origin, environment);

    const destination = new URL(
        '/shop/' + business,
        base.origin
    ).href;

    return storefrontSVG(destination);
}

// Table and product codes: the destination is the stable opaque /q/{id}
// context address; the tenant-scoped qrView check proves ownership and the
// code is refused once retired or disabled. A QR never carries authority.
export async function downloadContextQR(
    db, token, business, qr, origin, environment, qrView
) {
    const q = await qrView(db, token, business, qr);

    need(q && q.status === 'active', 'qr_unavailable');
    need(['table', 'product'].includes(q.kind), 'invalid_qr');

    const base = validatedBase(origin, environment);

    return storefrontSVG(new URL('/q/' + q.id, base.origin).href);
}
