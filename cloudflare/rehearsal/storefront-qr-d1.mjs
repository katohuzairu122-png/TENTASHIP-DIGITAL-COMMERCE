import qrcode from 'qrcode-generator';
import {storefrontView} from './catalogue-authoring-d1.mjs';
import {need} from './onboarding-d1.mjs';
import {qrView,resolveQR} from './qr-d1.mjs';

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

export async function downloadStorefrontQR(
    db, token, business, origin, environment
) {
    const store = await storefrontView(
        db, token, business
    );

    need(store.configured && store.public,
         'not_found');

    const base = approvedQROrigin(origin,environment);

    const destination = new URL(
        '/shop/' + business,
        base.origin
    ).href;

    return storefrontSVG(destination);
}

// The same canonical-origin policy applies to all downloadable public QR destinations.
export function approvedQROrigin(origin,environment){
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

// Read only: reuse existing QR record and publication guard. Export never increments scan counters.
export async function destinationQR(db,token,business,id,origin,environment){
    const record=await qrView(db,token,business,id);
    need(record.status==='active','qr_unavailable');
    await resolveQR(db,id,false);
    const base=approvedQROrigin(origin,environment);
    const destination=new URL('/q/'+record.id,base.origin).href;
    return {id:record.id,kind:record.kind,destination,matrix:storefrontMatrix(destination)};
}

