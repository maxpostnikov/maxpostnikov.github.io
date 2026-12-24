/** Drive a frame-based effect with Phaser's time scale and report cancellation. */
export default async function playEffectClock(scene, duration, render) {
    let tween;
    let cancel;
    try {
        return await new Promise((resolve, reject) => {
            cancel = () => resolve(false);
            scene.events.once("shutdown", cancel);
            const clock = { elapsed: 0 };
            const update = () => {
                try {
                    render(clock.elapsed);
                } catch (error) {
                    reject(error);
                }
            };
            render(0);
            tween = scene.tweens.add({
                targets: clock, elapsed: duration, duration, ease: "Linear",
                onUpdate: update,
                onComplete: () => {
                    clock.elapsed = duration;
                    update();
                    resolve(true);
                },
                onStop: cancel
            });
        });
    } finally {
        scene.events.off("shutdown", cancel);
        tween?.remove();
    }
}
